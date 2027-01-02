import { describe, expect, it } from 'vitest'
import { parseBotsConfig, resolveTaskStagesBots } from '../task-stages-bots'
import { storeBoardProject, type StoreBoardData } from './task-store-board'
import { emptyProjectFile } from './task-store-mutations'
import { parseStoreRegistry, seedStoreRegistry } from './task-store-registry'
import { withStoreRoster } from './task-store-roster'
import { fixtureRegistry } from './task-store.test-fixture'
import type { StoreRegistry } from './task-store-types'

const PARATANT: StoreRegistry = {
  schemaVersion: 1,
  project: { id: 'paratant', name: 'Paratant', prefix: 'PAR', leadBot: 'paratant' },
  bots: [
    {
      id: 'paratant',
      name: '@Paratant',
      spaces: [{ machine: 'macbook', space: 'paratant' }],
      herdrPrefix: 'paratant',
      avatar: { initials: 'PA', color: '#1d4ed8' },
      grokBotId: '2b015486-52ab-4d43-9986-25b1920c76bc'
    }
  ]
}

const storeOf = (...registries: StoreRegistry[]): StoreBoardData => ({
  projects: registries.map((r) => storeBoardProject(r, emptyProjectFile(r.project.id)))
})

const bots = (config: unknown = undefined) =>
  resolveTaskStagesBots(parseBotsConfig(config), 'DESKTOP-DR4BFHS')

describe('withStoreRoster: store-only projects and bots join the board', () => {
  it('adds the project and its bot after the configured ones', () => {
    const merged = withStoreRoster(bots(), storeOf(fixtureRegistry('ditlo'), PARATANT))
    expect(merged.projects.map((p) => p.id)).toEqual([
      'zhy',
      'duricor',
      'ditlo',
      'whippets',
      'paratant'
    ])
    expect(merged.bots.at(-1)).toEqual({
      id: 'paratant',
      name: '@Paratant',
      project: 'paratant',
      spaces: [{ machine: 'macbook', space: 'paratant' }],
      herdrPrefix: 'paratant',
      avatar: { initials: 'PA', color: '#1d4ed8' },
      grokBotId: '2b015486-52ab-4d43-9986-25b1920c76bc'
    })
    // Configured bots are untouched (their registry copies add nothing).
    expect(merged.bots.filter((b) => b.project === 'ditlo')).toHaveLength(1)
  })

  it('keeps the config in charge: its entries win, removed bots stay out, fromStore false', () => {
    const configured = bots({
      projects: [{ id: 'paratant', name: 'Paratant (config)' }],
      list: [
        {
          id: 'paratant',
          name: '@Paratant config',
          project: 'paratant',
          spaces: ['macbook/p2']
        },
        { id: 'whippets', remove: true }
      ]
    })
    const merged = withStoreRoster(configured, storeOf(PARATANT, fixtureRegistry('whippets')))
    expect(merged.projects.find((p) => p.id === 'paratant')?.name).toBe('Paratant (config)')
    expect(merged.bots.find((b) => b.id === 'paratant')?.name).toBe('@Paratant config')
    expect(merged.bots.some((b) => b.id === 'whippets')).toBe(false)
    const off = bots({ fromStore: false })
    expect(withStoreRoster(off, storeOf(PARATANT))).toBe(off)
  })

  it('adds nothing from an unavailable project or without a store', () => {
    const base = bots()
    expect(withStoreRoster(base, undefined)).toBe(base)
    expect(
      withStoreRoster(base, {
        projects: [
          {
            project: 'paratant',
            name: 'Paratant',
            status: 'unavailable',
            error: 'x',
            leadBot: null,
            open: [],
            history: []
          }
        ]
      })
    ).toBe(base)
  })
})

describe('config and registry fields for a config-only project', () => {
  it('parses prefix, leadBot and grokBotId from task-stages.json, and seeds the registry with them', () => {
    const config = bots({
      projects: [{ id: 'paratant', name: 'Paratant', prefix: 'PAR', leadBot: 'paratant' }],
      list: [
        {
          id: 'paratant',
          name: '@Paratant',
          project: 'paratant',
          spaces: ['macbook/paratant'],
          grokBotId: '2B015486-52AB-4D43-9986-25B1920C76BC',
          avatar: { initials: 'PA', color: '#1D4ED8' }
        },
        { id: 'p2', name: 'p2', project: 'paratant', spaces: [], grokBotId: 'nope' }
      ]
    })
    expect(config.projects.at(-1)).toEqual({
      id: 'paratant',
      name: 'Paratant',
      prefix: 'PAR',
      leadBot: 'paratant'
    })
    expect(config.bots.find((b) => b.id === 'paratant')?.grokBotId).toBe(
      '2b015486-52ab-4d43-9986-25b1920c76bc'
    )
    expect(config.bots.find((b) => b.id === 'p2')?.grokBotId).toBeUndefined()
    const seeded = seedStoreRegistry(config, 'paratant')!
    expect(seeded.project).toEqual({
      id: 'paratant',
      name: 'Paratant',
      prefix: 'PAR',
      leadBot: 'paratant'
    })
    expect(seeded.bots[0]).toMatchObject({
      avatar: { initials: 'PA', color: '#1d4ed8' },
      grokBotId: '2b015486-52ab-4d43-9986-25b1920c76bc'
    })
    // A bad prefix in config is ignored (the first three letters are used, as before).
    const bad = bots({ projects: [{ id: 'paratant', prefix: 'p-1' }] })
    expect(bad.projects.at(-1)).toEqual({ id: 'paratant', name: 'paratant' })
  })

  it('keeps a valid avatar and Grok Bot id from registry.json and drops invalid ones', () => {
    const parsed = parseStoreRegistry(
      {
        ...PARATANT,
        bots: [
          {
            ...PARATANT.bots[0],
            avatar: { initials: '<b>', color: 'red', image: 'file:///x.png' }
          },
          { id: 'b2', name: 'b2', spaces: [], grokBotId: 42 }
        ]
      },
      'paratant'
    )!
    expect(parsed.bots[0]!.avatar).toBeUndefined()
    expect(parsed.bots[0]!.grokBotId).toBe('2b015486-52ab-4d43-9986-25b1920c76bc')
    expect(parsed.bots[1]!.grokBotId).toBeUndefined()
    expect(parseStoreRegistry(PARATANT, 'paratant')!.bots[0]!.avatar).toEqual({
      initials: 'PA',
      color: '#1d4ed8'
    })
  })
})
