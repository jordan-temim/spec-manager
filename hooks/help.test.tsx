import { expect, test } from 'claude-code/testing'

import { POLL_MS } from './config'
import { fakeRepo, mountPane, runCommand } from './fake-repo.test.helpers'
import type { On } from './fake-repo.test.helpers'

// The help page: opened from "? Help" beside the logo, three tabs, and back to the pane

// A repository at /repo holding these modules (the repo top itself by default), none with
// a change
const fakeModules = (on: On, modules = ['/repo']) => {
  // Every folder on the way down to a module, the module included
  const folders = new Set(['/repo', ...modules.flatMap(m => m.split('/').slice(2).map((_, i, parts) => `/repo/${parts.slice(0, i + 1).join('/')}`))])
  // A folder's entries: the next step down to each module, a module's openspec/
  const entriesOf = (path: string) => {
    const below = modules.filter(m => m.startsWith(`${path}/`)).map(m => m.slice(path.length + 1).split('/')[0]!)
    return [...(path === '/repo' ? ['.git'] : []), ...new Set(below), ...(modules.includes(path) ? ['openspec'] : [])]
  }
  fakeRepo(on, { tree: Object.fromEntries([...folders].map(path => [path, entriesOf(path)])) })
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`on the ${surface}, "? Help" opens the help page, its tabs switch, Back returns`, async ($, on) => {
    fakeModules(on)
    await runCommand($)
    const ui = await mountPane($, { surface })
    const shown = async (text: RegExp) => (await ui.find({ type: 'Text', text })) !== undefined
    try {
      expect(await shown(/^CHANGES$/)).toBe(true)
      expect(await shown(/How spec manager works/)).toBe(false)

      await ui.press({ key: 'help:open' })
      // The cycle first: every OpenSpec step, the optional ones said so, the pane itself gone
      expect(await shown(/How spec manager works/)).toBe(true)
      for (const command of ['propose', 'apply-change', 'archive-change']) expect(await shown(new RegExp(`^/openspec-${command}$`))).toBe(true)
      for (const command of ['explore', 'update-change', 'sync-specs']) expect(await shown(new RegExp(`^/openspec-${command} · optional$`))).toBe(true)
      // OpenSpec 1.x may have them under other names: every one of the cycle is given
      for (const command of ['explore', 'propose', 'update', 'apply', 'sync', 'archive']) expect(await shown(new RegExp(`^On OpenSpec 1\\.x, .*/opsx:${command}\\b`))).toBe(true)
      expect(await shown(/^CHANGES$/)).toBe(false)

      await ui.press({ key: 'help-tab:marks' })
      expect(await shown(/^A task to do: the AI builds them all$/)).toBe(true)
      expect(await shown(/task for you/i)).toBe(false)
      expect(await shown(/^A step the AI holds$/)).toBe(true)
      expect(await shown(/^A step waiting on you$/)).toBe(true)
      // The terminal's symbols: the two the AI's step takes, in a change and in the overview
      for (const symbol of [/^◐ ◉$/, /^◎$/]) expect(await shown(symbol)).toBe(surface === 'terminal')
      expect(await shown(/^\/openspec-propose$/)).toBe(false)
      // The ↗ is the desktop's alone, as the links it explains
      expect(await shown(/in the Files tab/)).toBe(surface === 'desktop')

      await ui.press({ key: 'help-tab:commands' })
      expect(await shown(/^\/spec-manager <module>$/)).toBe(true)
      // The interval it states is the poll's own, not a number written beside it
      expect(await shown(new RegExp(`every ${POLL_MS / 1000} s,`))).toBe(true)

      await ui.press({ key: 'help:back' })
      expect(await shown(/^CHANGES$/)).toBe(true)
      expect(await shown(/How spec manager works/)).toBe(false)
    } finally {
      await ui.unmount()
    }
  })
}

// The number's colour: the terminal's Text colour, the fill of the desktop's picture
for (const surface of ['terminal', 'desktop'] as const) {
  test(`on the ${surface}, each step of the cycle is numbered in the colour of who takes it`, async ($, on) => {
    fakeModules(on)
    await runCommand($)
    const ui = await mountPane($, { surface })
    try {
      await ui.press({ key: 'help:open' })
      // A step's number: its Text on the terminal; on the desktop the first child of its
      // card's row, the picture whose circle is filled in the colour
      const colorOf = async (n: number) => {
        if (surface === 'terminal') return ((await ui.find({ type: 'Text', text: new RegExp(`^${n}\\.$`) })) as any)?.props?.color
        const number = ((await ui.find({ key: `help-step:${n - 1}` })) as any)?.children?.[0]
        if (!number) return undefined
        return number.type === 'Svg' && number.props.alt === `${n}` ? /<circle [^>]*fill="([^"]+)"/.exec(number.props.source)?.[1] : 'not the number'
      }
      const AI = '#d97757'
      const YOU = '#378ADD'
      // explore, review and archive are yours; propose, update, apply and sync the AI's
      const colors = await Promise.all([1, 2, 3, 4, 5, 6, 7].map(colorOf))
      expect(colors).toEqual([YOU, AI, YOU, AI, AI, AI, YOU])
      expect(await colorOf(8)).toBe(undefined)
    } finally {
      await ui.unmount()
    }
  })
}

test('/spec-manager closes the help page: the module or overview it asks for shows', async ($, on) => {
  fakeModules(on, ['/repo/packages/paiement', '/repo/packages/catalogue'])
  await runCommand($, 'all')
  const ui = await mountPane($)
  const shown = async (text: RegExp) => (await ui.find({ type: 'Text', text })) !== undefined
  try {
    // A module, the other, the overview, each after another view, so a command that kept the
    // last one fails; with no argument, the view last chosen comes back, a module's or the
    // overview, as the command does at session start
    const steps = [['paiement', 'paiement'], ['', 'paiement'], ['catalogue', 'catalogue'], ['all', ''], ['', '']] as const
    for (const [args, module] of steps) {
      await ui.press({ key: 'help:open' })
      expect(await shown(/How spec manager works/)).toBe(true)
      await runCommand($, args)
      expect(await shown(/How spec manager works/)).toBe(false)
      // A module's own view names it (by its path from the repo top) among the others; the
      // overview lists them all
      for (const name of ['paiement', 'catalogue']) expect(await shown(new RegExp(`^packages/${name}$`))).toBe(!module || module === name)
      expect(await shown(/^ · 1 other module$/)).toBe(module !== '')
      expect(await shown(/MODULES/)).toBe(module === '')
      expect((await ui.find({ key: 'modules:all' })) !== undefined).toBe(module !== '')
    }
  } finally {
    await ui.unmount()
  }
})

// The number a picture on the desktop, words on the terminal: the row the same on both
for (const surface of ['terminal', 'desktop'] as const) {
  test(`on the ${surface}, a step's number stands beside its words, not above them`, async ($, on) => {
    fakeModules(on)
    await runCommand($)
    const ui = await mountPane($, { surface })
    try {
      await ui.press({ key: 'help:open' })
      // The card's row holds the number and the words as two children of its own: grouped in
      // one column, the number would sit above the title
      const step = await ui.find({ key: 'help-step:0' })
      expect(step?.props.flexDirection).toBe('row')
      expect(step?.children.map(child => (child as { type?: string }).type)).toEqual([surface === 'desktop' ? 'Svg' : 'Text', 'Box'])
    } finally {
      await ui.unmount()
    }
  })
}
