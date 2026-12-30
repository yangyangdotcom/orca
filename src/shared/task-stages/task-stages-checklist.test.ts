import { describe, expect, it } from 'vitest'
import { parseBuildChecklist } from './task-stages-checklist'

describe('parseBuildChecklist', () => {
  it('reads marks under the Build steps heading only', () => {
    const text = [
      '# Plan',
      '- [x] not a build step',
      '## Build steps',
      '- [x] Decode packet 0x3A',
      '- [~] Wire server handler',
      '  - [ ] nested item',
      '- [X] Done upper',
      '## Review',
      '- [ ] ignored'
    ].join('\n')
    expect(parseBuildChecklist(text)).toEqual([
      { label: 'Decode packet 0x3A', state: 'done' },
      { label: 'Wire server handler', state: 'in-progress' },
      { label: 'nested item', state: 'todo' },
      { label: 'Done upper', state: 'done' }
    ])
  })

  it('reads the Chinese heading and keeps deeper sub-headings in scope', () => {
    const text = ['## 构建步骤', '### 客户端', '- [x] 解码', '## 其他', '- [ ] ignored'].join('\n')
    expect(parseBuildChecklist(text)).toEqual([{ label: '解码', state: 'done' }])
  })

  it('reads every checklist line when there is no heading', () => {
    expect(parseBuildChecklist('- [ ] a\r\nprose\r\n- [x] b')).toEqual([
      { label: 'a', state: 'todo' },
      { label: 'b', state: 'done' }
    ])
  })

  it('returns null when there are no checklist lines', () => {
    expect(parseBuildChecklist('# Plan\njust prose')).toBeNull()
  })

  it('caps at 40 steps and 80-character labels', () => {
    const lines = Array.from({ length: 45 }, (_, i) => `- [ ] step ${i}`)
    expect(parseBuildChecklist(lines.join('\n'))).toHaveLength(40)
    const long = `- [ ] ${'x'.repeat(100)}`
    expect(parseBuildChecklist(long)?.[0]?.label).toHaveLength(80)
  })
})
