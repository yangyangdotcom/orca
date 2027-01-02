/**
 * Test support only: the per-machine task-stages.json blocks of docs/borca-rollout.md, with the
 * placeholders there filled by fictional folders. The launch and isolation tests start sessions
 * through these exact shapes, so a block in the doc that Borca would refuse fails a test.
 * No real account folder, e-mail address or token is in here.
 */

export const FIXTURE_PERSONAL_EMAIL = 'personal-login@example.invalid'
export const FIXTURE_CENTRAL_URL = 'http://100.64.0.10:6791'

export const DR4BFHS_ZHY_ACCOUNT = 'C:/Users/User/.claude-swap-backup/sessions/9-zhy-fixture'
export const MAC_MINI_ZHY_ACCOUNT = '/Users/mac2.02/.claude-zhy-fixture'
export const MACBOOK_DURICOR_ACCOUNT = '/Users/bnai/.claude-duricor-fixture'

const ZHY_MODELS = ['opus', 'fable']

/**
 * The registry.json `orca borca-task admin add-bot` writes for Paratant (docs/borca-rollout.md,
 * "Adding a bot"): not a seeded project, so the store gets it from this file alone.
 */
export const PARATANT_REGISTRY = {
  schemaVersion: 1,
  project: { id: 'paratant', name: 'Paratant', prefix: 'PAR', leadBot: 'paratant' },
  bots: [
    {
      id: 'paratant',
      name: '@Paratant',
      spaces: [{ machine: 'macbook', space: 'paratant' }],
      herdrPrefix: 'paratant',
      avatar: { initials: 'PA', color: '#1d4ed8', image: 'paratant' },
      grokBotId: '2b015486-52ab-4d43-9986-25b1920c76bc'
    }
  ]
}

/** DESKTOP-DR4BFHS: the central store, six zhy game bots. */
export function dr4bfhsConfig(): Record<string, unknown> {
  return {
    enabled: true,
    taskStore: {
      enabled: true,
      api: { tailscale: true },
      satellites: {
        'mac-mini': { projects: ['zhy'] },
        macbook: { projects: ['duricor', 'ditlo', 'whippets', 'paratant'] }
      }
    },
    claudeAccounts: {
      zhy: { label: 'zhy', configDir: DR4BFHS_ZHY_ACCOUNT, projects: ['zhy'] }
    },
    sessions: {
      enabled: true,
      machine: 'desktop',
      bots: {
        mayou: 'borca',
        fanqie: 'borca',
        xiaoyao: 'borca',
        zhangxin: 'borca',
        lele: 'borca',
        jinbaolai: 'borca'
      },
      projects: {
        zhy: {
          machines: ['desktop', 'mac-mini'],
          roots: { desktop: ['C:/Users/User/Documents/DL'] },
          claudeAccount: 'zhy',
          models: ZHY_MODELS
        }
      }
    }
  }
}

/** mac-mini: @zhy and @zhy Vision, a satellite of DR4BFHS. */
export function macMiniConfig(): Record<string, unknown> {
  return {
    enabled: true,
    taskStore: {
      enabled: true,
      central: {
        url: FIXTURE_CENTRAL_URL,
        tokenFile: '/Users/mac2.02/.borca/mac-mini.machine.token'
      }
    },
    claudeAccounts: {
      zhy: { label: 'zhy', configDir: MAC_MINI_ZHY_ACCOUNT, projects: ['zhy'] }
    },
    sessions: {
      enabled: true,
      machine: 'mac-mini',
      bots: { zhy: 'borca', vision: 'borca' },
      projects: {
        zhy: {
          machines: ['desktop', 'mac-mini'],
          roots: { 'mac-mini': ['/Users/mac2.02/Documents/zhy', '/Users/mac2.02/Documents/DL'] },
          claudeAccount: 'zhy',
          models: ZHY_MODELS
        }
      }
    }
  }
}

/**
 * MacBook: @Duricor (its own account), @Ditlo, @Whippets and @Paratant (the default ~/.claude
 * login). Paratant's project and bot come from `orca borca-task admin add-bot` (PARATANT_REGISTRY).
 */
export function macbookConfig(): Record<string, unknown> {
  return {
    enabled: true,
    taskStore: {
      enabled: true,
      central: {
        url: FIXTURE_CENTRAL_URL,
        tokenFile: '/Users/bnai/.borca/macbook.machine.token'
      }
    },
    claudeAccounts: {
      duricor: { label: 'duricor', configDir: MACBOOK_DURICOR_ACCOUNT, projects: ['duricor'] },
      personal: {
        label: 'personal',
        default: true,
        email: FIXTURE_PERSONAL_EMAIL,
        projects: ['ditlo', 'whippets', 'paratant']
      }
    },
    sessions: {
      enabled: true,
      machine: 'macbook',
      bots: { duricor: 'borca', ditlo: 'borca', whippets: 'borca', paratant: 'borca' },
      projects: {
        duricor: {
          machines: ['macbook'],
          roots: { macbook: ['/Users/bnai/Documents/duricor*'] },
          claudeAccount: 'duricor',
          models: ZHY_MODELS
        },
        ditlo: {
          machines: ['macbook'],
          roots: { macbook: ['/Users/bnai/Documents/ditlo*'] },
          claudeAccount: 'personal',
          models: ZHY_MODELS
        },
        whippets: {
          machines: ['macbook'],
          roots: { macbook: ['/Users/bnai/Documents/whippets*'] },
          claudeAccount: 'personal',
          models: ZHY_MODELS
        },
        paratant: {
          machines: ['macbook'],
          roots: { macbook: ['/Users/bnai/Documents/paratant*'] },
          claudeAccount: 'personal',
          models: ZHY_MODELS
        }
      }
    }
  }
}

/** Folders that exist on each machine in the tests (Borca never creates one). */
export const EXISTING_FOLDERS: Record<string, readonly string[]> = {
  desktop: [
    'C:/Users/User/Documents/DL',
    'C:/Users/User/Documents/DL/mayou_apk',
    'C:/Users/User/Documents/DL/fanqie-client',
    'C:/Users/User/Documents/DL/xiaoyao-server',
    'C:/Users/User/Documents/DL/zhangxin',
    'C:/Users/User/Documents/DL/lele-client',
    'C:/Users/User/Documents/DL/jinbaolai',
    'C:/Users/User/Documents/Other',
    DR4BFHS_ZHY_ACCOUNT
  ],
  'mac-mini': [
    '/Users/mac2.02/Documents/zhy',
    '/Users/mac2.02/Documents/zhy/queji',
    '/Users/mac2.02/Documents/DL',
    '/Users/mac2.02/Documents/DL/cloud_poker_ai-majsoul-brade',
    MAC_MINI_ZHY_ACCOUNT
  ],
  macbook: [
    '/Users/bnai/Documents',
    '/Users/bnai/Documents/duricor-wpt',
    '/Users/bnai/Documents/ditlo-web',
    '/Users/bnai/Documents/whippets-app',
    '/Users/bnai/Documents/paratant-ios',
    '/Users/bnai/.claude',
    MACBOOK_DURICOR_ACCOUNT
  ]
}

/** A stand-in for the session runtime's fs on one machine: only EXISTING_FOLDERS exist. */
export function machineFs(machine: string) {
  const folders = EXISTING_FOLDERS[machine] ?? []
  const has = (path: string): boolean => folders.includes(path.replace(/\/+$/, ''))
  return {
    realpath: async (path: string) => {
      if (!has(path)) {
        throw Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' })
      }
      return path.replace(/\/+$/, '')
    },
    isDirectory: async (path: string) => has(path)
  }
}
