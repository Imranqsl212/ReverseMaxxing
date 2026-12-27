// Only reached under --self-check. Every selector targets a visible part of
// the real app. No web content or native files are substituted in these steps.
enum WindowChecks {
    typealias Step = (String, String, String)
    // A local fixture may supply numbers and canonical RVAs only. No selectors,
    // actions, script fragments, filenames or other text are supplied by the test.
    struct Catalog: Decodable {
        enum Mode: String, Decodable { case save, repeatVisit, reopen }
        struct Call: Decodable { let site, target: String }
        let id: String
        let row, starts: Int
        let rva: String
        let outgoing: [Call]
        let mode: Mode

        var valid: Bool {
            func address(_ value: String) -> Bool {
                guard let n = UInt64(value.dropFirst(2), radix:16) else { return false }
                return value == "0x" + String(n,radix:16)
            }
            return row > 0 && row <= starts && starts <= Int(Int32.max) && address(rva) &&
                !outgoing.isEmpty && outgoing.count <= 16 &&
                outgoing.allSatisfy { address($0.site) && address($0.target) } &&
                Set(outgoing.map(\.site)).count == outgoing.count
        }

        var steps: [Step] {
            guard valid, let call = outgoing.first else { return [] }
            let site = call.site, target = call.target
            let paused = "q('.dpa-bar[data-status=paused]')"
            // Only the recent-project row on Home. The similarly named toolbar
            // button starts analysis and must never be used by this check.
            let recent = "q('.rm-home .rm-recents [data-deep=resume]')"
            let rowButton = #"q('[data-deep=start][data-ordinal="\#(row)"][data-rva="\#(rva)"]')"#
            let preview = #"q('[data-deep=preview-pane][data-status=preview][data-rva="\#(rva)"]')"#
            let place = #"q('[data-deep=place][data-rva="\#(rva)"][data-site="\#(site)"]')"#
            let instruction = #"q('[data-deep=preview-code] [role=option][data-rva="\#(site)"]')"#
            let selected = "\(instruction)?.getAttribute('aria-selected')==='true'"
            let save = #"q('[data-deep=place-save][data-site="\#(site)"]')"#
            let saved = "\(place) && \(selected) && \(save)?.dataset.saved==='true'"
            let pairs = outgoing.map { "['\($0.site)','\($0.target)']" }.joined(separator:",")
            let outgoingPanel = #"[data-deep=range-calls][data-direction=out][data-status=indexed][data-rva="\#(rva)"]"#
            let out = """
                \(paused) && \(preview) && \(rowButton)?.getAttribute('aria-current')==='location' &&
                q('\(outgoingPanel)') && !q('[data-deep=range-next]') &&
                JSON.stringify(Array.from(document.querySelectorAll('\(outgoingPanel) [data-deep=range-call][data-source="\(rva)"]'),
                    item=>[item.dataset.site,item.dataset.target]))===JSON.stringify([\(pairs)])
                """
            let edge = #"[data-deep=range-call][data-source="\#(rva)"][data-site="\#(site)"][data-target="\#(target)"]"#
            let find = "q('\(outgoingPanel) \(edge) [data-deep=range-find]')"
            let incoming = #"[data-deep=range-calls][data-direction=in][data-rva="\#(target)"]"#
            let arrived = """
                \(paused) && q('[data-deep=preview-pane][data-status=preview][data-rva="\(target)"]') &&
                q('\(incoming) [data-deep=range-match]') && q('\(incoming) \(edge)')
                """
            let back = "q('[data-deep=back]:enabled').click()"
            var result: [Step] = [
                ("catalog-home", recent, "\(recent).click()"),
                ("catalog-project", "\(paused) && q('[data-deep=early-index]')",
                 "const b=q('[data-deep=early-index]'); if(b.getAttribute('aria-pressed')!=='true')b.click()")
            ]
            if mode != .save {
                result += [
                    ("catalog-bookmark", "\(paused) && \(place) && q('[data-deep=place-open]:enabled')",
                     "q('[data-deep=place-open]').click()"),
                    ("catalog-restored",
                     #"\#(paused) && \#(preview) && \#(saved) && q('[data-deep=place-origin][data-site="\#(site)"]')"#,
                     mode == .reopen ? "" : back)
                ]
                if mode == .reopen { return result }
            }
            result += [
                ("catalog-ready",
                 #"\#(paused) && !q('[data-deep=place-origin]') && q('[data-deep=early-pager][data-total="\#(starts)"]') && q('[data-deep=early-row]')"#,
                 """
                 const f=q('[data-deep=early-row]'); f.focus()
                 Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(f,'\(row)')
                 f.dispatchEvent(new Event('input',{bubbles:true}))
                 """),
                ("catalog-jump", "q('[data-deep=early-row]')?.value==='\(row)' && q('[data-deep=early-jump]:enabled')",
                 "q('[data-deep=early-jump]').click()"),
                ("catalog-row", rowButton, "\(rowButton).click()"),
                ("catalog-preview", "\(paused) && \(preview) && q('[data-deep=range-open][aria-expanded=false]')",
                 "q('[data-deep=range-open]').click()"),
                ("catalog-reveal", "\(out) && \(find)", "\(find).scrollIntoView({block:'center'})"),
                ("catalog-outgoing", "\(out) && \(find)", "\(find).click()"),
                ("catalog-match", arrived, "q('\(incoming) \(edge)').scrollIntoView({block:'center'})"),
                ("catalog-incoming", arrived, back),
                ("catalog-back", out, mode == .save ? "\(instruction).click()" : "")
            ]
            if mode == .save {
                result += [
                    ("catalog-select", "\(paused) && \(selected) && \(save)?.disabled===false", "\(save).click()"),
                    ("catalog-saved", "\(paused) && \(saved)", "")
                ]
            }
            return result
        }
    }
    // Keep the original decimal tokens out of JavaScript Number and NSNumber.
    static let exactNumbers = "[9007199254740991,9007199254740992,9007199254740993,-9007199254740993,-9223372036854775808,9223372036854775807,18446744073709551615]"
    static let transferJSON = """
    {"format":"rmx-portable-project-v2","name":"Musée","binaries":[],"pipeline":null,
     "layout":{"numbers":\(exactNumbers),"rmxPlaygroundV1":{"revision":3,"progress":{
     "format":"rmx.playground/1","lesson":"branch","exercise":1,"completed":[0,4],
     "attempts":[1,0,0,0,2,0,0,0,0,0,0,0,0,0,0,0,0,0],"inputs":[3,4,90]}}}}
    """
    static let transfer: [Step] = [
        ("transfer-home", "q('[data-action=restore]') && !q('.rm-start')", "q('[data-action=restore]').click()"),
        ("transfer-project", "q('[data-pg=input][data-field=count]')?.value==='3' && q('.save-project')", "q('[data-pg=line][data-line=\"3\"]').click()"),
        ("else-active", "q('[data-pg=trace]')?.textContent.includes('False') && q('[data-pg=trace]').textContent.includes('else') && q('[data-pg=result]').textContent==='90'", "const f=q('[data-pg=input][data-field=count]');f.value='4';f.dispatchEvent(new Event('input',{bubbles:true}))"),
        ("else-inactive", "q('[data-pg=line][data-line=\"3\"][data-skipped=true]') && q('[data-pg=result]').textContent==='70'", "const f=q('[data-pg=input][data-field=count]');f.value='3';f.dispatchEvent(new Event('input',{bubbles:true}))"),
        ("else-restored", "q('[data-pg=trace]')?.textContent.includes('False') && q('[data-pg=result]').textContent==='90'", "q('.save-project').click()"),
        ("transfer-saved", "q('[data-pg=save][data-state=saved]')", "")
    ]
    static let width: [Step] = [
        ("home", "q('[data-action=compare-builds]')", "q('[data-action=compare-builds]').click()"),
        ("width-choose", "q('[data-width=open]')", "q('[data-width=open]').click()"),
        ("width-first", "q('[data-width=input]')?.value==='9' && q('[data-width=result-a]')?.textContent.trim().startsWith('6') && q('[data-width=result-b]')?.textContent.trim().startsWith('7')", "q('[data-width=equal]').click()"),
        ("width-equal", "q('[data-width=input]')?.value==='11' && q('[data-width=result-a]')?.textContent===q('[data-width=result-b]')?.textContent", "q('[data-width=back]').click()"),
        ("width-back", "q('[data-width=input]')?.value==='9'", "q('[data-width=preview]').click()"),
        ("width-export", "q('[data-width=record]')?.textContent.includes('studio-width/1') && !q('[data-width=record]').textContent.includes('_output_width')", "const el=q('[data-width=select-b]');el.value='2';el.dispatchEvent(new Event('change',{bubbles:true}))"),
        ("width-control", "q('[data-width=summary]')?.textContent.includes('248') && q('[data-width=next]')?.disabled", "")
    ]
    static let onboarding: [Step] = [
        ("home","q('.rm-ctas > button.vg-open.primary:first-child')?.textContent.includes('Choose file') && !q('.rm-ctas > button.primary:not(.vg-open)') && q('[data-action=pixel]')?.textContent.includes('Pixel Lab') && q('[data-action=playground]') && q('[data-action=restore]') && q('[data-policy=offline]') && q('html').lang==='en' && !q('.rm-start') && q('.rm-home').scrollWidth<=q('.rm-home').clientWidth","q('[data-action=pixel]').click()"),
        ("learn","q('[data-lab=red-value]')?.value==='240' && q('[data-lab=root]').scrollWidth<=q('[data-lab=root]').clientWidth","const f=q('[data-lab=answer]');f.value='157';f.dispatchEvent(new Event('input',{bubbles:true}));q('[data-lab=check]').click()"),
        ("evidence","q('[data-lab=output]')?.textContent==='157' && q('[data-observed=true]') && q('[data-lab=reference]')?.textContent.includes('pixel.c:4')","q('[data-lab=save]').click()"),
        ("report","q('[data-lab=status]')?.textContent.includes('ReverseMaxxing-pixel.md')","q('[data-lab=next]').click()"),
        ("source","q('[data-lab=reference]')?.textContent.includes('pixel.c:5')","q('[data-lab=ir]').click()"),
        ("snapshot","q('[data-lab=reference]')?.textContent.includes('LLVM IR')","q('[data-lab=pseudo]').click()"),
        ("outline","q('[data-lab=reference]')?.textContent.includes('Generated outline')","const f=q('[data-lab=green-value]');f.value='131';f.dispatchEvent(new Event('input',{bubbles:true}))"),
        ("change","!q('[data-lab=output]') && q('[data-lab=green-value]')?.value==='131'","q('[data-lab=reveal]').click()"),
        ("recalculate","q('[data-lab=output]')?.textContent==='158' && q('[data-observed=true]')","q('[data-lab=compare]').click()"),
        ("compare-start","q('[data-lab=green-value]')?.value==='132' && !q('[data-lab=output]')","q('[data-lab=reveal]').click()"),
        ("compare","q('[data-lab=output]')?.textContent==='158' && q('[data-observed=false]') && q('[data-lab=compare-note]')?.textContent.includes('1587')","q('[data-lab=first-change]').click()"),
        ("compare-step","q('[data-lab=step][aria-pressed=true]')?.textContent==='2' && q('[data-lab=pseudo]')?.getAttribute('aria-pressed')==='true'","q('[data-lab=c]').click()"),
        ("compare-source","q('[data-lab=reference]')?.textContent.includes('pixel.c:5')","q('[data-lab=compare-back]').click()"),
        ("compare-return","q('[data-lab=green-value]')?.value==='131'","q('[data-lab=poster]').click()"),
        ("poster","q('[data-lab=cutoff-value]')","const f=q('[data-lab=cutoff-value]');f.value='159';f.dispatchEvent(new Event('input',{bubbles:true}));q('[data-lab=reveal]').click()"),
        ("poster-result","q('[data-lab=output]')?.textContent==='0' && q('[data-observed=false]')","q('[data-lab=close]').click()"),
        ("home-return","document.activeElement===q('[data-action=pixel]')",""),
        ("language","q('[data-language]')?.value==='en'","const f=q('[data-language]');f.value='ru';f.dispatchEvent(new Event('change',{bubbles:true}))"),
        ("language-ru","q('html').lang==='ru' && q('.rm-nav[data-lang=ru]') && window.rmPreferences.status()==='saved'","q('dialog[open] button.primary').click()"),
        ("home-ru","!q('dialog[open]') && q('.rm-ctas > button.vg-open.primary:first-child')?.textContent.includes('Выбрать файл') && q('[data-action=pixel]')?.textContent.includes('Лаборатория цвета')",""),
        ("learn-ru","q('[data-lab=reveal]')?.textContent.includes('Ответ')",""),
        ("learn-zoom","q('[data-lab=reveal]') && q('[data-lab=root]').scrollWidth<=q('[data-lab=root]').clientWidth && q('.rm-nav').scrollWidth<=innerWidth+1 && Array.from(document.querySelectorAll('.rm-tabs>.rm-tab, .rm-tabs summary')).every(b=>Array.from(b.children).some(el=>el.getBoundingClientRect().width>12))","q('.rm-tools summary').click()"),
        ("menu-zoom","q('.rm-tools[open]') && (()=>{const panel=q('.rm-popup'),r=panel.getBoundingClientRect();return r.width>200 && r.height>100 && r.left>=0 && r.top>=0 && r.right<=innerWidth && r.bottom<=innerHeight && getComputedStyle(panel).opacity==='1' && panel.contains(document.elementFromPoint(r.left+20,r.top+20))})()","q('.rm-tools summary').click();q('[data-lab=close]').click()")
    ]
    static let englishGuide: [Step] = [
        ("home","q('[data-example=elf]') && q('[data-policy=offline]') && q('html').lang==='en' && !q('.rm-start')","q('[data-example=elf]').click()"),
        ("tickets","q('.rms-code') && q('.rms-list')?.textContent.includes('admission')","[...document.querySelectorAll('.rms-function')].find(x=>x.textContent.includes('admission')).click()"),
        ("selected","q('.rms-code')?.textContent.includes('admission') && q('.rms-compare-source:not(:disabled)')","q('.rms-compare-source').click()"),
        ("original","q('.rms-original')?.textContent.includes('tickets.c') && q('.rms-generated .rms-code')?.textContent.includes('admission') && q('.rms-class-go[aria-pressed=true]')?.textContent==='admission' && q('.rms-fare-result')?.textContent.includes('= 850') && q('.rms-comparison').scrollWidth<=q('.rms-comparison').clientWidth+1","q('.rms-class-try').click()"),
        ("inputs","q('[data-fare=children]')===document.activeElement && q('.rms-fare-result').getBoundingClientRect().bottom<=innerHeight && q('.rms-fare-result').getBoundingClientRect().top>0","const n=q('[data-fare=children]');n.value='2';n.dispatchEvent(new Event('input'))"),
        ("discount","q('.rms-fare-result')?.textContent.includes('= 900') && q('.rms-fare-result')?.textContent.includes('Discount 0')","q('.rms-class-go[data-name=group_saving]').click()"),
        ("definition","q('.rms-class-go[aria-pressed=true]')?.textContent==='group_saving' && q('.rms-original')?.textContent.includes('>= 5') && q('.rms-generated .rms-code')?.textContent.includes('group_saving') && q('.rms-fare-result')?.textContent.includes('= 900')","const n=q('[data-fare=children]');n.value='';n.dispatchEvent(new Event('input'))"),
        ("invalid-count","q('[data-fare=children][aria-invalid=true]') && !q('.rms-fare-part')","q('.rms-class-reset').click();q('.rms-class-details summary').click()"),
        ("full-source","q('.rms-class-details[open] [data-match]') && q('.rms-fare-result')?.textContent.includes('= 850')","q('.rms-class-go[data-name=admission]').click()"),
        ("original-return","q('.rms-class-go[aria-pressed=true]')?.textContent==='admission' && q('.rms-generated .rms-code')?.textContent.includes('admission')","q('.rms-compare-source').click()"),
        ("close-original","!q('.rms-comparison') && q('.rms-code')?.textContent.includes('admission') && q('.rms-ask:not(:disabled)')","q('.rms-ask').click()"),
        ("assistant","q('[data-copilot=offline-topic]')?.selectedOptions[0]?.textContent==='Explain simply' && q('[data-copilot=provider]')","q('[data-copilot=provider]').click()"),
        ("provider","q('[data-copilot=select]')?.value==='offline' && q('[data-copilot=save]:not(:disabled)')","q('[data-copilot=save]').click()"),
        ("provider-saved","!q('dialog[open]') && q('[data-copilot=offline-ask]:not(:disabled)')","q('[data-copilot=offline-ask]').click()"),
        ("explanation","q('[data-copilot=offline-answer]')?.textContent.includes('Local guide') && q('[data-copilot=offline-answer]')?.textContent.includes('Line ') && q('.vg-current-answer [data-copilot=check-all]')","q('.vg-current-answer [data-copilot=check-all]').click()"),
        ("verified","q('.vg-current-answer [data-matched=true][data-copilot=evidence-source]') && !q('.vg-current-answer [data-matched=false]')","q('.vg-current-answer [data-copilot=check-status]').scrollIntoView({block:'center'})"),
        ("first-proof","q('.vg-current-answer [data-copilot=check-status]')?.textContent.includes('Matched') && q('[data-copilot=handout] summary')","q('[data-copilot=handout] summary').click()"),
        ("study-sheet","q('[data-copilot=handout] pre')?.textContent.includes('Original teaching source') && q('[data-copilot=handout] pre')?.textContent.includes('tickets.c')","q('[data-copilot=handout-save]').click()"),
        ("sheet-saved","q('[data-copilot=handout-status]')?.textContent.includes('ReverseMaxxing-evidence.md')","q('[data-copilot=handout] summary').click();q('.vg-current-answer [data-copilot=evidence-source]').click()"),
        ("first-line","q('.rms-highlight')","q('.rms-ask').click()"),
        ("assistant-return","q('[data-copilot=offline-topic]') && q('[data-copilot=program-tab]')","q('[data-copilot=program-tab]').click()"),
        ("overview","q('[data-copilot=program-mode]')?.value==='offline' && q('[data-copilot=program-overview]:not(:disabled)')","q('[data-copilot=program-overview]').click()"),
        ("links","q('[data-copilot=program-answer]')?.textContent.includes('Direct links') && q('[data-copilot=program-answer] summary')","q('[data-copilot=program-answer] summary').click()"),
        ("link-check","q('[data-copilot=program-answer] [data-copilot=check-all]:not(:disabled)')","q('[data-copilot=program-answer] [data-copilot=check-all]').click()"),
        ("graph-proof","q('[data-copilot=program-answer] [data-matched=true]') && !q('[data-copilot=program-answer] [data-matched=false]')","q('[data-copilot=program-answer] .vg-chip').click()"),
        ("graph-linked","q('.rms-code') && q('[data-policy=offline]') && !window.rmClose()","q('[aria-label=\"Close Assistant panel\"]')?.click()"),
        ("close-panel","!q('[aria-label=\"Close Assistant panel\"]') && q('.rms-code')","[...document.querySelectorAll('.rms-function')].find(x=>x.textContent.includes('child_fare')).click()"),
        ("remember-function","q('.rms-code')?.textContent.includes('child_fare') && q('.rms-function[aria-pressed=true]')?.textContent.includes('child_fare') && q('[aria-label=Bookmark]:not(:disabled)')","q('[aria-label=Bookmark]').click()"),
        ("remember-star","q('[aria-label=Bookmark][aria-pressed=true]:not(:disabled)')","q('[aria-label=Note]').click()"),
        ("notes-undo-creation","q('[data-note=undo]:not(:disabled)') && !q('[data-note=redo]')","q('[data-note=undo]').click()"),
        ("notes-redo-creation","q('[aria-label=Bookmark][aria-pressed=false]') && q('[data-note=redo]:not(:disabled)') && !q('[data-note=undo]')","q('[data-note=redo]').click()"),
        ("notes-created-again","q('[aria-label=Bookmark][aria-pressed=true]') && q('[data-note=undo]:not(:disabled)')",""),
        ("remember-edit","q('.rms-note textarea')","const f=q('.rms-note textarea');f.value='Детский билет · 入場券 🎟';f.dispatchEvent(new Event('input',{bubbles:true}));f.dispatchEvent(new KeyboardEvent('keydown',{key:'s',metaKey:true,bubbles:true}))"),
        ("remember-note","!q('.rms-note') && q('[aria-label=Bookmark]:not(:disabled)') && !window.rmClose()","q('[aria-label=Note]').click()"),
        ("notes-undo-edit","q('.rms-note textarea')?.value.includes('入場券') && q('[data-note=undo]:not(:disabled)')","q('[data-note=undo]').click()"),
        ("notes-redo-edit","q('.rms-note textarea')?.value==='' && q('[data-note=redo]:not(:disabled)') && q('[aria-label=Bookmark][aria-pressed=true]')","q('[data-note=redo]').click()"),
        ("notes-edited-again","q('.rms-note textarea')?.value==='Детский билет · 入場券 🎟' && !q('[data-note=redo]') && !window.rmClose()","q('[aria-label=Note]').click();q('.rms-tab[aria-label=ASM]').click()"),
        ("remember-location","q('.rms-tab[aria-label=ASM][aria-selected=true]') && window.rmPreferences.status()==='saved' && JSON.parse(localStorage.getItem('rmx-reading-v1'))?.recent?.[0]?.tab==='ASM'","")
    ]
    static let resumeGuide: [Step] = [
        ("resume-start","q('.rm-row[data-resume]')?.textContent.includes('Resume · ASM') && q('[data-policy=offline]')","q('.rm-row[data-resume]').click()"),
        ("resume-studio","q('.rms-function[aria-pressed=true]')?.textContent.includes('child_fare') && q('.rms-tab[aria-label=ASM][aria-selected=true]') && q('.rms-listing .rms-link') && q('.rms-ask:not(:disabled)')","q('.rms-ask').click()"),
        ("resume-session","q('[data-copilot=program-tab]') && q('.vg-function-chat h2')?.textContent.includes('child_fare')","q('[data-copilot=program-tab]').click()"),
        ("resume-history","document.querySelectorAll('.vg-message').length===4 && q('[data-copilot=program-answer]')?.textContent.includes('Direct links') && q('[data-policy=offline]') && !window.rmClose()","q('.rm-nav [aria-label=Library]').click()"),
        ("notes-library","q('[data-notes=start]') && q('.rm-library').scrollWidth<=q('.rm-library').clientWidth","q('[data-notes=start]').click()"),
        ("notes-all","q('[data-notes=field]')===document.activeElement && q('.rm-note-matches')?.textContent.includes('入場券')","q('[data-notes=starred]').click()"),
        ("notes-stars","q('[data-notes=starred]')?.checked && q('.rm-note-matches [role=img]')","const f=q('[data-notes=field]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(f,'absent price');f.dispatchEvent(new Event('input',{bubbles:true}))"),
        ("notes-none","q('[data-notes=status]')?.textContent.includes('No matches') && !q('[data-notes=open]')","const f=q('[data-notes=field]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(f,'БИЛЕТ');f.dispatchEvent(new Event('input',{bubbles:true}));f.focus()"),
        ("notes-find","q('[data-notes=open]') && q('.rm-note-matches')?.textContent.includes('入場券') && q('.rm-notes-browser').scrollWidth<=q('.rm-notes-browser').clientWidth","q('[data-notes=field]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))"),
        ("notes-return","document.activeElement===q('[data-notes=open]')","q('[data-notes=open]').click()"),
        ("notes-at-source","q('.rms-function[aria-pressed=true]')?.textContent.includes('child_fare') && document.activeElement===q('.rms-note textarea') && q('.rms-note textarea')?.value==='Детский билет · 入場券 🎟' && !q('[data-note=undo],[data-note=redo]') && !window.rmClose()","")
    ]
    static var reopenPanelCopy: [Step] {
        [("home","q('.rm-practice') && !q('.rm-start')","tool('Script editor')"),
         editorFiles[0],editorFiles[1],
         ("after-relaunch","q('.rme-current:not(.rme-changed)')?.textContent.includes('Касса.py') && q('.rme-format')?.textContent.includes('BOM') && q('.rme-format')?.textContent.includes('CRLF') && q('.rme-source')?.value==='# Билет\\nprint(800)\\n' && !q('.rme-stdout') && !window.rmClose()","")]
    }
    static let noteExchange: [Step] = [
        ("notes-choose","q('dialog.rm-review[open] [data-review=open]')","q('[data-review=open]').click()"),
        ("notes-preview","q('.rm-review-pair')?.textContent.includes('Two tickets · 東京') && q('.rm-review-pair')?.textContent.includes('Сбор за заказ') && q('[data-review=review]').disabled","q('[data-review=pick]').click()"),
        ("notes-select","q('[data-review=review]:not(:disabled)')","q('[data-review=review]').click()"),
        ("notes-confirm","q('[data-review=apply]') && q('.rm-review-summary')?.textContent.includes('tickets')","q('[data-review=apply]').click()"),
        ("notes-saved","q('[data-review=undo]') && q('[data-review=status]')?.textContent.includes('1')","q('[data-review=undo]').click()"),
        ("notes-reverted","q('.rm-review-pair')?.textContent.includes('Сбор за заказ') && q('[data-review=status]')?.textContent.includes('восстановлены')","q('.rm-modal-close').click()"),
        ("notes-back","!q('dialog.sheet') && q('[data-review=start]')","window.rmMenu('search')")
    ]
    static let migration: [Step] = [
        ("copy-home", "q('.rm-row')?.textContent.includes('Музей') && !q('.rm-start')", "q('.rm-row').click()"),
        ("copy-function", "/admission|check_ticket/.test(q('.rms-list')?.textContent||'') && q('.rms-code')", "q('[data-page=copilot]').click()"),
        ("copy-history", "q('.vg-chat')?.textContent.includes('Запись 084') && q('.vg-earlier') && q('[data-copilot=program-mode]')?.value==='offline'", "q('.vg-earlier').click()"),
        ("copy-history-first", "q('.vg-chat')?.textContent.includes('Запись 001') && !q('.vg-earlier')", "tool('Data pipeline')"),
        ("copy-draft", "q('.rfp-status')?.textContent.includes('Версия 1') && q('[data-pipeline=document]')", "q('[data-pipeline=document]').click()"),
        ("copy-document", "q('.rfp-document[open]')", "q('[data-pipeline=tables]').click()"),
        ("copy-table", "q('[data-pipeline=table-text]')?.value.includes('Перенос')", "q('.rfp-document').close();q('[data-manifest=open]').click()"),
        ("copy-manifest", "q('[data-manifest=classic]')", "q('[data-manifest=classic]').click()"),
        ("copy-transfer", "!q('dialog[open]')", "q('[data-manifest=open]').click()"),
        ("copy-to-15", "q('[data-manifest=transfer15]')", "q('[data-manifest=transfer15]').click()"),
        ("copy-ready", "!q('dialog[open]')", "q('.save-project').click()"),
        ("export", "true", "")
    ]

    static let playground: [Step] = [
        ("practice-open", "q('[data-pg=playground][data-lesson=receipt][data-exercise=\"0\"] [data-pg=answer]')", "const f=q('[data-pg=answer]');f.value='381';f.dispatchEvent(new Event('input',{bubbles:true}));q('[data-pg=check]').click()"),
        ("practice-retry", "q('[data-pg=feedback][data-state=wrong]')", "const f=q('[data-pg=answer]');f.value='380';f.dispatchEvent(new Event('input',{bubbles:true}));q('[data-pg=check]').click()"),
        ("practice-answer", "q('[data-pg=feedback][data-state=correct]') && q('[data-pg=next]:not(:disabled)')", "q('[data-pg=next]').click()"),
        ("practice-saved", "q('[data-pg=playground][data-exercise=\"1\"] [data-pg=save][data-state=saved]')", "window.rmMenu('home')"),
        ("practice-home", "q('.rm-practice')", "q('.rm-practice').click()"),
        ("practice-reopened", "q('[data-pg=playground][data-exercise=\"1\"] [data-pg=practice]')", "q('[data-pg=practice]').click()"),
        ("practice-input", "q('[data-pg=input][data-field=count]')", "const f=q('[data-pg=input][data-field=count]');f.value='6';f.dispatchEvent(new Event('input',{bubbles:true}))"),
        ("practice-total", "q('[data-pg=result]')?.textContent.includes('450')", "q('[data-pg=practice]').click()"),
        ("practice-reset", "q('[data-pg=playground][data-mode=quiz] [data-pg=save][data-state=saved]')", "")
    ]

    // Check all remaining fixed questions after the first lesson, including
    // keyboard-friendly choice controls, exact formatted strings and persistence.
    static let remainingCourse: [Step] = {
        let solutions = ["300","305","100","90","130","text-join","number-sum","text-sum",
                         "280","210","300","6","2","9","2-07 09:05","12-34 16:45","7-01 00:00"]
        var result: [Step] = []
        for (index,answer) in solutions.enumerated() {
            let number = index + 2
            let field = (7...9).contains(number) ? "[data-pg=choice][value=\(answer)]" : "[data-pg=answer]"
            let type = (7...9).contains(number) ? "f.click()" :
                "f.value='\(answer)';f.dispatchEvent(new Event('input',{bubbles:true}))"
            result.append(("course-\(number)-input", "q('\(field)') && q('[data-pg=check]')",
                "const f=q('\(field)');\(type);q('[data-pg=check]').click()"))
            let condition = "q('[data-pg=score]')?.textContent==='\(number) / 18' && q('[data-pg=feedback][data-state=correct]') && q('[data-pg=save][data-state=saved]')"
            if number == 18 {
                result.append(("course-complete",condition+" && !q('[data-pg=next]') && q('.pg-question')?.textContent.includes('Курс пройден')","window.rmMenu('home')"))
            } else {
                result.append(("course-\(number)",condition+" && q('[data-pg=next]:not(:disabled)')","q('[data-pg=next]').click()"))
            }
        }
        result.append(("course-switch","q('.rm-practice')","q('.rm-practice').click()"))
        result.append(("course-return","q('[data-pg=score]')?.textContent==='18 / 18' && !q('[data-pg=answer]')","q('[data-progress=open]').click()"))
        return result
    }()

    static let splitPanels: [Step] = [
        ("split-even", "q('.rms-layout[data-view-state=ready]') && q('.rms-pin-divider')?.getAttribute('aria-valuenow')==='50'", "const d=q('.rms-pin-divider');d.focus();d.dispatchEvent(new KeyboardEvent('keydown',{key:d.getAttribute('aria-orientation')==='horizontal'?'ArrowUp':'ArrowLeft',bubbles:true}))"),
        ("split-pinned", "q('.rms-layout[data-view-state=ready]') && q('.rms-pin-divider')?.getAttribute('aria-valuenow')==='55'", "q('button[data-panel-zoom=pinned]').click()"),
        ("split-zoom", "document.activeElement===q('button[data-panel-zoom=pinned]') && q('.rms-docked:not([hidden]) .rms-file-details') && q('.rms-pin-divider[hidden]') && q('.rms-panes>.rms-panel[hidden]')", "document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))"),
        ("split-return", "q('.rms-panes>.rms-panel:not([hidden])') && q('.rms-pin-divider:not([hidden])')?.getAttribute('aria-valuenow')==='55'", "q('button[data-panel-zoom=main]').click()"),
        ("split-main", "q('.rms-panes .rms-docked[hidden]') && document.activeElement===q('button[data-panel-zoom=main]') && q('.rms-pin-divider[hidden]')", "window.rmMenu('home')"),
        ("split-away", "q('.rm-practice')", "q('[aria-label=Studio]').click()"),
        ("split-restored", "q('.rms-layout[data-view-state=ready]') && q('.rms-docked:not([hidden]) .rms-file-details') && q('.rms-pin-divider:not([hidden])')?.getAttribute('aria-valuenow')==='55'", "q('.rms-dock-button').click()")
    ]

    static let nested: [Step] = [
        ("groups", "q('.rms-dock-dialog[open] [data-dock=groups]')", "q('[data-dock=groups]').click();q('[data-dock=groups]').click();q('[data-dock=close]').click()"),
        ("nested", "q('.rms-layout[data-view-state=ready]') && q('.rms-group[data-group=\"3\"] .rms-panel')", "window.rmMenu('home')"),
        ("groups-away", "q('.rm-practice')", "q('[aria-label=Studio]').click()"),
        ("groups-restored", "q('.rms-layout[data-view-state=ready]') && q('.rms-group[data-group=\"3\"] .rms-panel')", "q('.rms-dock-button').click()"),
        ("groups-edit", "q('.rms-dock-dialog[open] [data-dock=merge]')", "q('[data-dock=merge]').click();q('[data-dock=close]').click()"),
        ("groups-merged", "q('.rms-layout[data-view-state=ready]') && !q('.rms-group[data-group=\"3\"]') && q('button.rms-lineno')", "q('button.rms-lineno').click()")
    ]

    static let draftHistory: [Step] = [
        ("versions", "q('[data-pipeline=versions-list]')?.value==='2' && q('[data-pipeline=version-details]')?.textContent.includes('Текстовых таблиц') && q('[data-pipeline=version-restore]:not(:disabled)')", "q('[data-pipeline=version-restore]').click()"),
        ("restored", "q('.rfp-status')?.textContent.includes('Версия 4') && !q('dialog[open]')", "q('[data-pipeline=versions]').click()"),
        ("versions-reopened", "q('[data-pipeline=versions-list]')?.value==='3' && q('[data-pipeline=version-restore]:not(:disabled)')", "q('[data-pipeline=version-restore]').click()"),
        ("restored-again", "q('.rfp-status')?.textContent.includes('Версия 5') && !q('dialog[open]')", "q('[data-pipeline=document]').click()"),
        ("versions-document", "q('.rfp-document[open]')", "q('[data-pipeline=tables]').click()"),
        ("versions-tables", "q('[data-pipeline=table-text]')?.value.includes('Строка 1')", "q('.rfp-document').close();tool('Assembly to C')")
    ]

    static let proof: [Step] = [
        ("proof-check","q('.vg-current-answer [data-copilot=check-all]')","q('.vg-current-answer [data-copilot=check-all]').click()"),
        ("proof-checked","q('.vg-current-answer [data-copilot=check-status]') && q('.vg-current-answer [data-matched=true]') && !q('.vg-current-answer [data-matched=false]')",""),
        ("proof", "q('.vg-current-answer [data-copilot=evidence-source]')", "q('.vg-current-answer [data-copilot=evidence-source]').click()"),
        ("proof-source", "q('.rms-line.rms-highlight')", "q('.rms-ask').click()"),
        ("proof-reopen", "q('[data-copilot=offline-ask]:not(:disabled)')", "q('[data-copilot=offline-ask]').click()"),
        ("proof-link", "q('.vg-current-answer [data-copilot=evidence-asm]')", "q('.vg-current-answer [data-copilot=evidence-asm]').click()"),
        ("proof-asm", "q('.rms-highlight .rms-source-jump') || q('.rms-highlight .rms-link')", "q('.rms-ask').click()"),
        ("privacy-default", "q('[data-copilot=privacy][data-local-only=true] [data-copilot=privacy-toggle]')", "q('[data-copilot=privacy-toggle]').click()"),
        ("privacy-consent", "q('[data-copilot=privacy-cancel]')", "q('[data-copilot=privacy-cancel]').click()"),
        ("privacy-cancelled", "q('[data-copilot=privacy][data-local-only=true] [data-copilot=privacy-toggle]')", "q('[data-copilot=privacy-toggle]').click()"),
        ("privacy-reopen", "q('[data-copilot=privacy-confirm]')", "q('[data-copilot=privacy-confirm]').click()"),
        ("privacy-granted", "q('[data-copilot=privacy][data-local-only=false] [data-copilot=privacy-toggle]')", "q('[data-copilot=privacy-toggle]').click()"),
        ("privacy-locked", "q('[data-copilot=privacy][data-local-only=true] [data-copilot=privacy-toggle]')", "q('.vg-tabs button').click()")
    ]

    static let kit: [Step] = [
        ("kit-verified", "q('[data-kit=result][data-status=verified]') && q('[data-kit=catalog] summary')", "q('[data-kit=catalog] summary').click();q('[data-kit=filter]').scrollIntoView({block:'center'})"),
        ("kit-catalog", "document.querySelectorAll('[data-kit=dependency]').length>30", "const field=q('[data-kit=filter]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'Ghidra');field.dispatchEvent(new Event('input',{bubbles:true}))"),
        ("kit-filter", "q('[data-kit=dependency] summary') && document.querySelectorAll('[data-kit=dependency]').length<15", "q('[data-kit=dependency] summary').click();q('[data-kit=dependency]').scrollIntoView({block:'center'})"),
        ("kit-record", "q('[data-kit=dependency][open]')?.textContent.includes('SHA-256')", "q('[aria-label=Studio]').click()")
    ]

    static let navigation: [Step] = [
        ("display-ru", "q('.rm-nav[data-lang=ru]') && q('[data-menu-language]') && q('[data-policy=offline]') && !window.rmClose()", "const f=q('[data-menu-language]');f.value='en';f.dispatchEvent(new Event('change',{bubbles:true}))"),
        ("display-error", "q('dialog [data-preferences=retry]') && window.rmPreferences.status()==='failed'", "if(!window.rmClose())throw Error('Lost preferences')"),
        ("display-guard", "q('[data-close-guard=open]')?.textContent.includes('Внешний вид') && q('[data-close-guard=open]').offsetHeight < 0.8*innerHeight && Array.from(document.querySelectorAll('[data-close-action]')).every(b=>b.offsetHeight>=32 && b.offsetHeight<=60 && b.scrollWidth<=b.clientWidth+1)", "q('[data-close-action=stay]').click()"),
        ("display-retry", "q('dialog [data-preferences=retry]') && !q('[data-close-guard=open]')", "q('dialog [data-preferences=retry]').click()"),
        ("display-en", "window.rmPreferences.status()==='saved' && !q('[data-preferences=retry]') && q('.rm-nav[data-lang=en] [aria-label=Library]') && q('.rm-open')?.textContent.includes('Choose file')", "const f=q('[data-menu-language]');f.value='ru';f.dispatchEvent(new Event('change',{bubbles:true}))"),
        ("display-restored", "q('.rm-nav[data-lang=ru] [data-page=projects]')?.textContent.includes('Проекты') && q('.rm-open')?.textContent.includes('Выбрать файл')", "q('dialog.sheet').dispatchEvent(new Event('cancel'));q('.rm-atlas-demo').click()")
    ]

    static let closeGuard: [Step] = [
        ("quit-warning", "q('[data-close-guard=open]')?.textContent.includes('Редактор') && q('[data-close-action=stay]')===document.activeElement", "q('[data-close-action=stay]').click()"),
        ("quit-cancelled", "!q('[data-close-guard]') && q('.rme-source')?.value.includes('flush=True')", "window.rmMenu('playground')")
    ]

    static let worksheet: [Step] = [
        ("worksheet", "q('[data-pg=score]')?.textContent==='18 / 18' && q('[data-pg=language]') && q('[data-pg=editor]')", "const box=q('[data-pg=language]');box.value='rust';box.dispatchEvent(new Event('change'));q('[data-pg=editor]').click()"),
        ("worksheet-open", "q('.rme-source')?.value.includes('fn two') && q('.rme-input[aria-label=\"Входные данные\"]')?.value==='7\\n1\\n0\\n0\\n' && q('[data-worksheet=verdict][data-state=waiting]') && !q('.rme-stdout')", "q('.rme-run').click()"),
        ("worksheet-match", "q('[data-worksheet=verdict][data-state=match]') && q('.rme-stdout')?.textContent.trim()==='7-01 00:00'", "const f=q('textarea.rme-input');f.value='7\\n1\\n30\\n0\\n';f.dispatchEvent(new Event('input'))"),
        ("worksheet-range", "q('[data-worksheet=verdict][data-state=input]') && q('.rme-stale') && !q('[data-worksheet=inspect]')", "const f=q('textarea.rme-input');f.value='7\\n1\\n14\\n2\\n';f.dispatchEvent(new Event('input'));q('.rme-run').click()"),
        ("worksheet-new", "q('[data-worksheet=verdict][data-state=match]') && q('.rme-stdout')?.textContent.trim()==='7-01 14:02' && q('[data-worksheet=inspect]')", "q('[data-worksheet=inspect]').click()"),
        ("worksheet-trace", "q('[data-pg=playground][data-mode=practice]') && q('[data-pg=result]')?.textContent.includes('7-01 14:02') && q('[data-pg=save][data-state=saved]')", "q('[data-pg=practice]').click()"),
        ("worksheet-again", "q('[data-pg=playground][data-mode=quiz]') && q('[data-pg=language]')?.value==='rust'", "q('[data-pg=editor]').click()"),
        ("worksheet-preserved", "q('textarea.rme-input')?.value==='7\\n1\\n14\\n2\\n' && q('[data-worksheet=verdict][data-state=match]')", "const f=q('.rme-source');f.value=f.value.replace('two(minute);','two(hour);');f.dispatchEvent(new Event('input'));q('.rme-run').click()"),
        ("worksheet-different", "q('[data-worksheet=verdict][data-state=different]')?.textContent.includes('7-01 14:02') && q('.rme-stdout')?.textContent.trim()==='7-01 14:14'", "q('[data-worksheet=back]').click()"),
        ("worksheet-back", "q('[data-pg=playground][data-mode=quiz]') && q('[data-pg=score]')?.textContent==='18 / 18' && q('[data-pg=save][data-state=saved]')", "tool('Script editor')")
    ]

    static let note: [Step] = [
        ("note-open", "q('.rms-note textarea') && document.activeElement===q('.rms-note textarea')", "const f=q('.rms-note textarea'); f.value='Учебная касса\\nСбор за заказ';f.dispatchEvent(new Event('input',{bubbles:true}));f.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))"),
        ("note-draft", "!q('.rms-note') && q('.rms-draft[aria-label=Заметка]')", "if(!window.rmClose())throw Error('Draft ignored')"),
        ("note-guard", "q('[data-close-guard=open]')?.textContent.includes('Заметки · 1') && document.activeElement===q('[data-close-action=stay]')", "q('[data-close-action=stay]').click();q('[aria-label=Заметка]').click()"),
        ("note-resumed", "q('.rms-note textarea')?.value==='Учебная касса\\nСбор за заказ'", "q('.rms-note textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'s',metaKey:true,bubbles:true}))"),
        ("note-saved", "!q('.rms-note') && q('[aria-label=Заметка]:not(.rms-draft)') && !window.rmClose()", "q('[aria-label=Заметка]').click()"),
        ("note-reopened", "q('.rms-note textarea')?.value==='Учебная касса\\nСбор за заказ'", "q('[aria-label=Заметка]').click();q('.rms-ask').click()")
    ]

    static let progressTransfer: [Step] = [
        ("lesson-export", "q('[data-progress=save]:not(:disabled)')", "q('[data-progress=save]').click()"),
        ("lesson-after-export", "!q('dialog[open]') && q('[data-session=project]')?.value && q('.notification')?.textContent.includes('rmx-lessons.json')", "const s=q('[data-session=project]');s.value='';s.dispatchEvent(new Event('change',{bubbles:true}))"),
        ("lesson-guest", "q('[data-pg=save][data-state=local]') && q('[data-pg=score]')?.textContent==='0 / 18' && !q('[data-pg=editor]')", "const f=q('[data-pg=answer]');f.value='380';f.dispatchEvent(new Event('input',{bubbles:true}));q('[data-pg=check]').click()"),
        ("lesson-temporary", "q('[data-pg=score]')?.textContent==='1 / 18'", "if(!window.rmClose())throw Error('Temporary lessons missing from close guard')"),
        ("lesson-guard", "q('[data-close-guard=open]')?.textContent.includes('Уроки в памяти окна')", "q('[data-close-action=stay]').click();const s=q('[data-session=project]');s.selectedIndex=1;s.dispatchEvent(new Event('change',{bubbles:true}))"),
        ("lesson-switch", "q('[data-pg=score]')?.textContent==='18 / 18' && q('[data-pg=save][data-state=saved]')", "q('[data-progress=open]').click()"),
        ("lesson-question", "q('[data-progress=temporary]')", "q('[data-progress=temporary]').click()"),
        ("lesson-summary", "q('[data-progress=merge]') && q('dialog[open]')?.textContent.includes('будет 18')", "q('[data-progress=merge]').click()"),
        ("lesson-confirmed", "!q('dialog[open]') && q('[data-pg=score]')?.textContent==='18 / 18' && q('[data-pg=playground][data-lesson=receipt]') && q('[data-pg=save][data-state=saved]')", "q('[data-pg=lesson][data-lesson=format]').click()"),
        ("lesson-last", "q('[data-pg=playground][data-lesson=format]') && q('[data-pg=score]')?.textContent==='18 / 18'", "document.querySelectorAll('[data-pg=exercise]')[2].click()"),
        ("lesson-restored", "q('[data-pg=playground][data-lesson=format][data-exercise=\"2\"]') && q('[data-pg=save][data-state=saved]') && !window.rmClose()", "tool('Script editor')")
    ]

    // The expected results are independent of the lesson generator. Each
    // exercise opens an actual editor tab and starts a fresh, local worker.
    static let worksheets: [Step] = {
        let lessons = [
            ("receipt",["380","300","305"]), ("branch",["100","90","130"]),
            ("types",["25","15","12"]), ("calls",["280","210","300"]),
            ("loop",["6","2","9"]), ("format",["2-07 09:05","12-34 16:45","7-01 00:00"])
        ]
        let languages = ["py","js","lua","c","cpp","java","rust"]
        var steps: [Step] = [
            ("home","q('.rm-practice') && document.documentElement.dataset.wasi==='ready'","q('.rm-practice').click()")
        ]
        for (lesson,answers) in lessons {
            for (index,expected) in answers.enumerated() {
                for language in languages {
                    let key = "\(lesson)-\(index+1)-\(language)"
                    let file = "\(lesson)-\(index+1)." + (language == "rust" ? "rs" : language)
                    let select = """
                        const compact=q('[data-pg=lesson-select]');
                        if(compact.offsetWidth){
                          compact.value='\(lesson)';compact.dispatchEvent(new Event('change'))
                        }else{q('[data-pg=lesson][data-lesson=\(lesson)]').click()}
                        document.querySelectorAll('[data-pg=exercise]')[\(index)].click();
                        if(q('[data-pg=playground]').dataset.mode==='quiz')q('[data-pg=practice]').click();
                        const lang=q('[data-pg=language]');lang.value='\(language)';
                        lang.dispatchEvent(new Event('change'));q('[data-pg=editor]').click()
                        """
                    steps.append(("prepare-"+key, "q('[data-pg=playground]') && q('[data-pg=score]')?.textContent==='0 / 18'", select))
                    steps.append(("start-"+key,
                        "q('.rme-current .rme-tab')?.getAttribute('aria-label')==='\(file)' && q('[data-worksheet=verdict][data-state=waiting]') && q('.rme-run:not(:disabled)') && !q('.rme-stdout')",
                        "q('.rme-run').click()"))
                    steps.append(("match-"+key,
                        "document.documentElement.dataset.lastRun==='\(language)-ok' && q('.rme-stdout')?.textContent==='\(expected)\\n' && q('[data-worksheet=verdict][data-state=match]')",
                        "q('.rme-current button.rme-tool').click();if(q('dialog[open]'))throw Error('Unedited worksheet marked dirty');window.rmMenu('playground')"))
                }
            }
        }
        steps.append(("worksheet-finish",
            "q('[data-pg=playground][data-mode=practice]') && q('[data-pg=score]')?.textContent==='0 / 18'",""))
        return steps
    }()

    static let editorFiles: [Step] = [
        ("menu-new", "q('.rme-source') && q('[data-editor-command=new]') && !q('dialog[open]')", "window.rmMenu('project')"),
        ("menu-open", "q('.rme-source')?.value==='' && q('[data-editor-command=open]') && !q('dialog[open]')", "window.rmMenu('import')"),
        ("menu-loaded", "q('.rme-current')?.textContent.includes('Касса.py') && q('.rme-format')?.textContent.includes('BOM') && q('.rme-format')?.textContent.includes('CRLF') && q('.rme-source')?.value==='# Билет\\nprint(380)\\n' && !q('.rme-stdout')", "const s=q('.rme-source');s.value=s.value.replace('380','500');s.dispatchEvent(new Event('input',{bubbles:true}))"),
        ("menu-changed", "q('.rme-current.rme-changed') && q('.rme-source')?.value.includes('print(500)')", "q('.rme-tools [aria-label=\"Сохранить как…\"]').click()"),
        ("menu-exported", "q('.rme-current:not(.rme-changed)')?.textContent.includes('Касса.py') && q('.notification')?.textContent.includes('Касса.py')", "tool('Data pipeline')")
    ]

    // Exercise the actual native menu actions, cancel both sheets and then
    // write one copy in the disposable folder. With --confirm-panel-save
    // the operator confirms the second save via the real system sheet.
    static var panels: [Step] {
        let editor = editorFiles
        let changed = "q('.rme-current.rme-changed') && !q('[data-editor-command=save]').disabled"
        func update(_ old:Int,_ new:Int) -> String {
            "const s=q('.rme-source');s.value=s.value.replace('\(old)','\(new)');s.dispatchEvent(new Event('input',{bubbles:true}))"
        }
        return [
            ("home", "q('.rm-atlas-demo') && !q('.rm-start')", "tool('Script editor')"),
            ("menu-new",editor[0].1,""),
            ("menu-open",editor[1].1,""),
            ("open-cancelled",editor[1].1,""),
            editor[2],editor[3],
            ("save-cancelled",editor[3].1,""),
            ("menu-exported",editor[4].1,update(500,650)),
            ("repeat-save",changed + " && q('.rme-source').value.includes('print(650)')",""),
            ("saved-again",editor[4].1,update(650,800)),
            ("readonly-save",changed + " && q('.rme-source').value.includes('print(800)')",""),
            ("readonly-refused",changed + " && q('.notification')?.textContent.includes('Текст остаётся во вкладке') && q('.rme-source').value.includes('print(800)')",""),
            ("external-change",changed + " && q('.rme-source').value.includes('print(800)')",""),
            ("external-cancelled",changed,""),
            ("exit-guard", "q('[data-close-guard=open]')?.textContent.includes('Касса.py') && q('[data-close-action=stay]')===document.activeElement", "q('[data-close-action=stay]').click()"),
            ("replace-request",changed + " && !q('[data-close-guard]')",""),
            ("replace-done",editor[4].1 + " && !window.rmClose()","")
        ]
    }

    static let returnToFile: [Step] = [
        ("source-open", "q('.rms-tab[aria-label=Bytes]')", "q('.rms-tab[aria-label=Bytes]').click()"),
        ("source-bytes", "q('button.rms-hex-byte')?.textContent.toUpperCase()==='7F'", "let bytes=document.querySelectorAll('button.rms-hex-byte');bytes[0].click();bytes[3].dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:true}))"),
        ("source-selection", "document.querySelectorAll('.rms-hex-byte[aria-pressed=true]').length===4 && Array.from(document.querySelectorAll('.rms-selection button')).find(b=>b.textContent.trim()==='В Byte pipeline' && b.getClientRects().length>0 && !b.disabled)", "Array.from(document.querySelectorAll('.rms-selection button')).find(b=>b.textContent.trim()==='В Byte pipeline' && b.getClientRects().length>0 && !b.disabled).click()"),
        ("source-link", "q('.rfp-origin')?.textContent.includes('tickets') && q('.rfp-origin')?.textContent.includes('0x0 – 0x3') && q('.rfp-origin button')?.textContent.includes('К смещению')", "q('.rfp-origin button').click()"),
        ("source-return", "Array.from(document.querySelectorAll('.rms-hex-byte[aria-pressed=true]'),e=>e.textContent.toUpperCase()).join('')==='7F454C46'", "tool('Debug session')")
    ]
}
