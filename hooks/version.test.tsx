import { expect, test } from 'claude-code/testing'

import { VERSION } from './config'
import { fakeRepo, mountPane, runCommand } from './fake-repo.test.helpers'

// The repository's one module, and the overview of two: each page has the footer. That
// VERSION is plugin.json's is checked by .github/workflows/check.yml: a test reads no file
for (const surface of ['terminal', 'desktop'] as const) {
  for (const [page, modules] of [['a module', ['a']], ['the overview', ['a', 'b']]] as const) {
    test(`on the ${surface}, ${page} ends with the plugin's version`, async ($, on) => {
      fakeRepo(on, { tree: { '/repo': ['.git', ...modules], ...Object.fromEntries(modules.map(m => [`/repo/${m}`, ['openspec']])) } })
      await runCommand($, modules.length > 1 ? 'all' : '')
      const ui = await mountPane($, { surface })
      try {
        const footer = await ui.find({ type: 'Text', text: /updated at/ })
        expect(footer?.text.endsWith(` · v${VERSION}`)).toBe(true)
      } finally {
        await ui.unmount()
      }
    })
  }
}
