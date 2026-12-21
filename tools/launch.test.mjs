// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const bytes = name => readFileSync(new URL('../' + name, import.meta.url))
const text = name => bytes(name).toString('utf8')
const home = 'https://imranqsl212.github.io/ReverseMaxxing/'
const repo = 'https://github.com/Imranqsl212/ReverseMaxxing'
const guides = ['README.md','README.ru.md','README.zh-CN.md','README.es.md','README.pt.md','README.ja.md']
const reviewed = new Set(text('tools/source-files.txt').trim().split('\n'))

const release = repo + '/releases/download/v2.0.0-rc.1/'
const downloads = [
  ['windows-x64', 'Windows-x64', 'Windows', 'x64'],
  ['windows-arm64', 'Windows-arm64', 'Windows', 'ARM64'],
  ['macos-arm64', 'Reader-macOS-arm64', 'macOS', 'Apple Silicon'],
  ['macos-x64', 'Reader-macOS-x64', 'macOS', 'Intel'],
  ['linux-x64', 'Linux-x64', 'Linux', 'x64'],
  ['linux-arm64', 'Linux-arm64', 'Linux', 'ARM64'],
]

for (const file of guides) test(file + ' maps each Reader download button to the correct release ZIP', () => {
  const guide = text(file)
  const matches = [...guide.matchAll(/\[!\[([^\]]+)\]\((assets\/download-[^)]+)\)\]\(([^)]+)\)/g)]
  assert.equal(matches.length, downloads.length)
  for (const [button, archive, platform, cpu] of downloads) {
    const icon = 'assets/download-' + button + '.svg'
    const match = matches.find(([, , name]) => name === icon)
    assert.ok(match, icon)
    const [, alt, , url] = match
    assert.equal(url, release + 'ReverseMaxxing-' + archive + '.zip')
    for (const label of [platform, cpu]) {
      assert.ok(alt.includes(label), alt)
      assert.ok(text(icon).includes('>' + label + '<'), icon)
    }
    assert.doesNotMatch(text(icon), /<(?:script|image|foreignObject)\b|\bhref=|url\(/i)
  }
  assert.ok(guide.includes('](' + release + 'SHA256SUMS)'))
  assert.ok(guide.includes('](' + repo + '/releases/tag/v2.0.0-rc.1)'))
})

for (const file of guides) test(file + ' keeps Studio setup separate from the six Reader ZIPs', () => {
  const guide = text(file)
  const url = repo + '/releases/download/studio-v2.0.0-rc.1/ReverseMaxxing-Studio-macOS-arm64-Setup.zip'
  const buttons = [...guide.matchAll(/\[!\[([^\]]+)\]\(assets\/studio-setup\.svg\)\]\(([^)]+)\)/g)]
  assert.equal(buttons.length, 1)
  const [, alt, href] = buttons[0]
  assert.equal(href, url)
  for (const label of ['Studio', 'macOS', 'Apple Silicon', 'ZIP']) assert.ok(alt.includes(label), alt)
  const svg = text('assets/studio-setup.svg')
  for (const label of ['Studio', 'Apple Silicon']) assert.ok(svg.includes('>' + label + '<'))
  assert.doesNotMatch(svg, /<(?:script|image|foreignObject)\b|\bhref=|url\(/i)
  assert.ok(guide.includes('](' + repo + '/releases/tag/studio-v2.0.0-rc.1)'))
  assert.ok(guide.includes('Apple Command Line Tools'))
  assert.ok(guide.includes('macOS 14'))
})

for (const file of guides) test(file + ' has a complete language switcher, lesson and offline path', () => {
  const guide = text(file)
  assert.ok(guide.indexOf('assets/studio.gif') < guide.indexOf('assets/pixel-lab.gif'))
  for (const term of ['PE','ELF','Mach-O','Studio','Reader','assets/studio.gif']) assert.ok(guide.includes(term),term)
  for (const other of guides) if (other !== file) assert.ok(guide.includes('](' + other + ')'), other)
  const ru = file === 'README.ru.md'
  const labels = ru ? ['Небо','Зелёный','Сравнить','Первое отличие'] : ['Sky','Green','Compare','First change']
  for (const item of [home + 'demo/index.html' + (ru ? '#lab-ru' : ''), home + (ru ? '?lang=ru' : '') + '#challenge' , repo + '/archive/refs/heads/main.zip',
    'docs/demo/index.html','assets/pixel-lab.gif','assets/banner.png','Go 1.26.4','portable/release_test.py',
    'docs/PLATFORMS.md','PRIVACY.md','LICENSE',...labels.map(label => '**' + label + '**'),'**131**','**132**','**158**',
    'node tools/benchmark.mjs']) assert.ok(guide.includes(item), item)
  assert.ok(guide.split(ru ? '**Проверить**' : '**Check**').length >= 3, 'Submit each prediction')
  for (const match of guide.matchAll(/(?:\]\(|src="|href=")(assets\/[^")]+)/g)) {
    assert.ok(reviewed.has(match[1]), match[1])
    assert.ok(bytes(match[1]).length > 0, match[1])
  }
})

test('shared visual identity and site destinations', () => {
  assert.deepEqual(bytes('port/mark.svg'),bytes('docs/site/media/mark.svg'))
  const site = text('docs/site/index.html')
  for (const item of [home + 'media/social.png', 'id="challenge"', 'media/favicon.svg', repo]) assert.ok(site.includes(item), item)
  for (const [image,w,h] of [['assets/banner.png',1600,424],['docs/site/media/social.png',1280,640]]) {
    const data = bytes(image)
    assert.equal(data.readUInt32BE(16),w)
    assert.equal(data.readUInt32BE(20),h)
  }
  for (const time of ['15.30 ms','1.04 ms']) {
    for (const file of ['README.md','docs/BENCHMARKS.md']) assert.ok(text(file).includes(time), file)
  }
})
