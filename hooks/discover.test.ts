import { expect, test } from 'claude-code/testing'

import { SCAN_MAX_DIRS } from './config'
import { discover, signature } from './discover'
import { isBroadFolder, isSharedFolder } from './files'
import { footer } from './format'

// The search for modules on its own, against a plain stand-in for the three calls it
// makes, built from one tree (a folder's sub-folders by path) as the engine would answer:
// a path exists when it is a folder of the tree, or an entry of one. An openspec/ the tree
// does not describe holds changes/. `cwd` is the session's folder, `delay` holds each
// listing for so many turns, so listings answer in another order than they were asked.
// `listed` keeps every path listed, in order. An entry is a folder, unless given as
// `{ name, kind: 'file' }`
type Tree = Record<string, (string | { name: string; kind: 'file' })[]>
const nameOf = (entry: Tree[string][number]) => (typeof entry === 'string' ? entry : entry.name)
const repo = (tree: Tree, { cwd = '/repo', delay = () => 0 }: { cwd?: string; delay?: (path: string) => number } = {}) => {
  const seen = { listings: 0 }
  const listed: string[] = []
  const $ = {
    session: { cwd: async () => cwd },
    fs: {
      exists: async (path: string) => {
        const parent = path.slice(0, path.lastIndexOf('/'))
        return path in tree || (tree[parent] ?? []).map(nameOf).includes(path.slice(parent.length + 1))
      },
      list: async (path: string) => {
        seen.listings++
        listed.push(path)
        for (let i = 0; i < delay(path); i++) await Promise.resolve()
        return (tree[path] ?? (path.endsWith('/openspec') ? ['changes'] : [])).map(entry =>
          typeof entry === 'string' ? { name: entry, kind: 'dir', size: 0, mtimeMs: 0, isLink: false } : { ...entry, size: 0, mtimeMs: 0, isLink: false },
        )
      },
    },
  }
  return { $: $ as any, seen, listed }
}

// A module first, then far more folders than the search walks, whatever that limit is
const LARGE: Record<string, string[]> = {
  '/repo': ['.git', 'a', 'big'],
  '/repo/a': ['openspec'],
  '/repo/big': Array.from({ length: SCAN_MAX_DIRS + 100 }, (_, i) => `d${i}`),
}

test('a repository too large to search whole is cut short, and the footer says so', async () => {
  const { $, seen } = repo(LARGE)
  const found = await discover($)
  expect(found.paths).toEqual(['/repo/a'])
  expect(found.isCut).toBe(true)
  // So many folders listed, and no more; then the openspec/ of the module found, to see it
  // is a root
  expect(seen.listings).toBe(SCAN_MAX_DIRS + 1)
  expect(footer({ nextPollAt: 0, updatedAt: 0, now: 0, isCut: found.isCut })).toContain(`search stopped after ${SCAN_MAX_DIRS} folders`)
  expect(footer({ nextPollAt: 0, updatedAt: 0, now: 0, isCut: false })).not.toContain('search stopped')
})

test('where a large repository is cut does not depend on which listing answers first', async () => {
  // Modules spread past the limit, in sub-folders whose listings answer in any order
  const big: string[] = []
  const tree: Record<string, string[]> = { '/repo': ['.git', 'big'], '/repo/big': big }
  for (let i = 0; i < 60; i++) {
    big.push(`g${i}`)
    tree[`/repo/big/g${i}`] = Array.from({ length: 40 }, (_, j) => (j === 0 ? 'openspec' : `d${j}`))
  }
  const quick = await discover(repo(tree).$)
  const scrambled = await discover(repo(tree, { delay: path => (path.length * 7) % 13 }).$)
  const reversed = await discover(repo(tree, { delay: path => 100 - (path.length % 100) }).$)
  expect(quick.isCut).toBe(true)
  expect(scrambled.paths).toEqual(quick.paths)
  expect(reversed.paths).toEqual(quick.paths)
})

test('a repository within the limit is searched whole, every module found in folder order', async () => {
  const { $, seen } = repo({
    '/repo': ['.git', 'apps', 'packages'],
    '/repo/apps': ['web'],
    '/repo/apps/web': ['openspec', 'src'],
    '/repo/packages': ['paiement', 'catalogue'],
    '/repo/packages/paiement': ['openspec'],
    '/repo/packages/catalogue': ['openspec'],
  })
  const found = await discover($)
  expect(found.isCut).toBe(false)
  expect(found.paths).toEqual(['/repo/apps/web', '/repo/packages/paiement', '/repo/packages/catalogue'])
  // Each folder once: the top, apps, web, web/src, packages and its two modules (never
  // .git); then each module's openspec/ once, to see it is a root, never deeper
  expect(seen.listings).toBe(10)
})

// A session in a home folder, or in a project inside a home folder kept in git: the
// search does not walk the whole home folder
test('a home folder is never searched whole, even as the repository top', async () => {
  const at = (cwd: string, tree: Record<string, string[]>) => repo(tree, { cwd })
  const home = { '/home/u': ['.git', 'openspec', 'code', 'Documents'], '/home/u/openspec': ['changes'], '/home/u/code': ['app'], '/home/u/code/app': ['openspec'], '/home/u/code/app/openspec': ['changes'], '/home/u/Documents': ['taxes'] }
  // In the home folder itself: its own module, nothing below
  const inHome = at('/home/u', home)
  expect((await discover(inHome.$)).paths).toEqual(['/home/u'])
  expect(inHome.listed.some(path => path.startsWith('/home/u/code') || path.startsWith('/home/u/Documents'))).toBe(false)
  // In a folder below it: that folder searched, not the rest of the home folder; the
  // module around the session (the home folder's, which openspec reads from there) kept
  const inCode = at('/home/u/code', home)
  const found = await discover(inCode.$)
  expect(found.paths).toEqual(['/home/u', '/home/u/code/app'])
  expect(found.base).toBe('/home/u')
  expect(inCode.listed.some(path => path.startsWith('/home/u/Documents'))).toBe(false)
})

// Another user of the machine may put a `.git` and an openspec/ in /tmp: from a session in
// /tmp/scratch, or in /tmp itself, nothing of theirs is taken as a module or listed
test('a folder every user may write in is never walked up into, searched or taken as a module', async () => {
  for (const [shared, cwd] of [['/tmp', '/tmp/scratch'], ['/var/tmp', '/var/tmp/x'], ['/dev/shm', '/dev/shm/x'], ['/mnt/c', '/mnt/c/Users/me/scratch'], ['C:', 'C:/scratch'], ['/tmp', '/tmp']]) {
    const tree: Record<string, string[]> = {
      [shared!]: ['.git', 'openspec', 'other'],
      [`${shared}/openspec`]: ['changes'],
      [`${shared}/other`]: ['openspec'],
      [`${shared}/other/openspec`]: ['changes'],
    }
    if (cwd !== shared) tree[cwd!] = []
    const { $, listed } = repo(tree, { cwd: cwd! })
    const found = await discover($)
    expect(found.base).toBe(cwd)
    expect(found.paths).toEqual([])
    expect(listed.some(path => path === shared || path.startsWith(`${shared}/other`) || path === `${shared}/openspec`)).toBe(false)
  }
  for (const dir of ['/tmp', '/tmp/', '/private/var/tmp', '/run/lock', '/Users/Shared', 'C:', 'c:/', 'C:/ProgramData', '//host/share', '/mnt/d']) expect(isSharedFolder(dir)).toBe(true)
  // The same Windows folders as WSL names them
  for (const dir of ['/mnt/c/ProgramData', '/mnt/c/Users/Public', '/mnt/d/Windows/Temp/']) expect(isSharedFolder(dir)).toBe(true)
  for (const dir of ['/', '/tmp/x', '/home/u/tmp', '/mnt/data', 'C:/repo', '/var', '/mnt/c/Users/me']) expect(isSharedFolder(dir)).toBe(false)
})

// A home folder is never searched whole, however the host spells it: in another case on
// a file system that ignores case, or as WSL names the Windows one
test('a home folder or a whole disk is known in every spelling, and a project in one is not', () => {
  for (const dir of ['/', '/home/u', '/var/home/u', '/Users/me', '/users/me', 'C:/Users/me', 'c:/users/me', 'C:', '/mnt/c', '/mnt/c/Users/me', '/mnt/C/users/me/', '/root', '/var/root']) expect(isBroadFolder(dir)).toBe(true)
  for (const dir of ['/home/u/project', '/Users/me/project', 'c:/users/me/project', '/mnt/c/Users/me/project', '/mnt/data', '/repo', 'C:/repo', '/var']) expect(isBroadFolder(dir)).toBe(false)
})

// A git submodule, or a repository cloned inside this one, is another repository: the
// pane opened here shows none of its modules and runs nothing in it. A session opened in
// it shows them, as its own
test('a repository nested in this one is neither searched nor taken as a module', async () => {
  const tree: Tree = {
    '/repo': ['.git', '.github', 'pay', 'vendored', 'worktree'],
    '/repo/pay': ['openspec', { name: '.gitkeep', kind: 'file' }],
    '/repo/vendored': ['.git', 'openspec', 'inner'],
    '/repo/vendored/inner': ['openspec'],
    // A git worktree's .git is a file, not a folder: its name is enough
    '/repo/worktree': [{ name: '.git', kind: 'file' }, 'openspec', 'inner'],
    '/repo/worktree/inner': ['openspec'],
  }
  const outer = repo(tree)
  expect((await discover(outer.$)).paths).toEqual(['/repo/pay'])
  expect(outer.listed.some(path => path.startsWith('/repo/vendored/') || path.startsWith('/repo/worktree/'))).toBe(false)

  const nested = await discover(repo(tree, { cwd: '/repo/vendored' }).$)
  expect(nested.base).toBe('/repo/vendored')
  expect(nested.paths).toEqual(['/repo/vendored', '/repo/vendored/inner'])
})

test("a module's fingerprint lists the folders of one level together, and stays the same for the same tree", async () => {
  const changes = ['c1', 'c2', 'c3', 'c4']
  const tree: Record<string, string[]> = {
    '/repo': ['.git', 'pay'],
    '/repo/pay': ['openspec'],
    '/repo/pay/openspec': ['changes', 'specs'],
    '/repo/pay/openspec/changes': changes,
    ...Object.fromEntries(changes.map(c => [`/repo/pay/openspec/changes/${c}`, ['specs']])),
    ...Object.fromEntries(changes.map(c => [`/repo/pay/openspec/changes/${c}/specs`, ['refunds']])),
  }
  const { $ } = repo(tree, { delay: () => 3 })
  const list = $.fs.list
  // The changes' own folders listed at the same time, counted apart from the other levels
  const isChange = (path: string) => /^\/repo\/pay\/openspec\/changes\/c\d$/.test(path)
  let running = 0
  let most = 0
  $.fs.list = async (path: string) => {
    if (isChange(path)) most = Math.max(most, ++running)
    try {
      return await list(path)
    } finally {
      if (isChange(path)) running--
    }
  }
  const first = await signature($, '/repo/pay')
  // The four changes' folders were listed at once, not one after the other
  expect(most).toBe(changes.length)
  for (const c of changes) expect(first).toContain(`/repo/pay/openspec/changes/${c}/specs/refunds:0`)
  // Listings answering in another order give the same fingerprint: built in the
  // folders' order, never in the order the answers came
  const reversed = repo(tree, { delay: path => (isChange(path) ? 10 - Number(path.slice(-1)) * 2 : path.length % 5) })
  expect(await signature(reversed.$, '/repo/pay')).toBe(first)
})

// The fingerprint runs at every check: a huge openspec/ tree costs at most as many
// listings as one search of the tree, never one per folder
test('a module\'s fingerprint lists at most as many folders as a search does', async () => {
  const many = Array.from({ length: SCAN_MAX_DIRS + 100 }, (_, i) => `c${i}`)
  const { $, seen } = repo({
    '/repo/pay': ['openspec'],
    '/repo/pay/openspec': ['changes'],
    '/repo/pay/openspec/changes': many,
    ...Object.fromEntries(many.map(c => [`/repo/pay/openspec/changes/${c}`, ['specs']])),
  })
  const fingerprint = await signature($, '/repo/pay')
  // The check of openspec/ itself, then the folders walked, up to the limit exactly
  expect(seen.listings).toBe(SCAN_MAX_DIRS + 1)
  // The changes listed first are walked into; every change still counts by its own name
  // and time from the listing of changes/; and the fingerprint says it was cut
  expect(fingerprint).toContain('/repo/pay/openspec/changes/c0/specs:0')
  expect(fingerprint).toContain(`/repo/pay/openspec/changes/c${SCAN_MAX_DIRS + 99}:0`)
  expect(fingerprint).not.toContain(`/repo/pay/openspec/changes/c${SCAN_MAX_DIRS + 99}/specs`)
  expect(fingerprint).toMatch(/cut: \d+ folders not listed/)
})

// OpenSpec names a capability by a path (specs/identity/user-auth/spec.md): the
// fingerprint reaches its spec.md, so editing it in place, which moves no folder's time,
// changes the fingerprint
test('a module\'s fingerprint changes when a nested capability\'s spec.md is edited in place', async () => {
  const tree: Record<string, string[]> = {
    '/repo/pay': ['openspec'],
    '/repo/pay/openspec': ['changes'],
    '/repo/pay/openspec/changes': ['add-auth'],
    '/repo/pay/openspec/changes/add-auth': ['specs'],
    '/repo/pay/openspec/changes/add-auth/specs': ['identity'],
    '/repo/pay/openspec/changes/add-auth/specs/identity': ['user-auth'],
    '/repo/pay/openspec/changes/add-auth/specs/identity/user-auth': ['spec.md'],
  }
  // Folders at time 0 always; the spec.md a file, at the time `edited` gives
  let edited = 1000
  const $ = {
    fs: {
      list: async (path: string) =>
        (tree[path] ?? []).map(name => (name === 'spec.md' ? { name, kind: 'file', size: 10, mtimeMs: edited, isLink: false } : { name, kind: 'dir', size: 0, mtimeMs: 0, isLink: false })),
    },
  } as any
  const before = await signature($, '/repo/pay')
  expect(before).toContain('/repo/pay/openspec/changes/add-auth/specs/identity/user-auth/spec.md:1000')
  edited = 2000
  expect(await signature($, '/repo/pay')).not.toBe(before)
})
