import { describe, expect, it } from 'vitest'
import { PROMPT_GROUP_LABELS, promptsOfGroup, REPORT_PROMPTS } from './prompts'

describe('周报指示词', () => {
  it('两组都有条目，id 不重复，且分组标签齐全', () => {
    expect(promptsOfGroup('analysis').length).toBeGreaterThan(0)
    expect(promptsOfGroup('portrait').length).toBeGreaterThan(0)
    expect(new Set(REPORT_PROMPTS.map((prompt) => prompt.id)).size).toBe(REPORT_PROMPTS.length)
    for (const group of ['analysis', 'portrait'] as const) {
      expect(PROMPT_GROUP_LABELS[group].title).toBeTruthy()
    }
  })

  it('每条指示词都有标题、说明与正文，且说明数据来源', () => {
    for (const prompt of REPORT_PROMPTS) {
      expect(prompt.title.length).toBeGreaterThan(0)
      expect(prompt.hint.length).toBeGreaterThan(0)
      expect(prompt.text.length).toBeGreaterThan(20)
      expect(prompt.text).toContain('数据')
    }
  })

  it('指示词是纯文本，不自带数据（数据走文件导出）', () => {
    const prompt = REPORT_PROMPTS[0]
    expect(prompt.text).not.toContain('```json')
    expect(prompt.text).not.toContain('"dataset"')
  })
})
