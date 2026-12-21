// SPDX-License-Identifier: MIT
// The browser may launch but stall while creating its very first tab. Bound
// that one operation separately from navigation and assertion timeouts.
// Callers own the browser and always close it in their outer finally block.
async function freshPage(browser, options, timeoutMs = 30_000) {
  let timer
  try {
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error('browser.newPage did not finish within ' + timeoutMs + ' ms. The page was not tested.'))
      }, timeoutMs)
    })
    return await Promise.race([browser.newPage(options), deadline])
  } finally {
    clearTimeout(timer)
  }
}

module.exports = {freshPage}
