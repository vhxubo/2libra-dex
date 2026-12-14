/**
 * 周报「指示词」：可一键复制、贴给其它 AI 的分析 / 画像指令。
 *
 * 两组：analysis（和页面现有区块一一对应的正经分析）与 portrait（俏皮的
 * 人物画像绘制）。文案里不写死具体数字——数据由用户导出的 JSON 提供，
 * 这样换一天、换个窗口复制同一条指示词依然成立。
 */
import { serializeFullReport } from './export'
import type { UserReport } from './types'

export type PromptGroup = 'analysis' | 'portrait'

export interface ReportPrompt {
  id: string
  group: PromptGroup
  /** 按钮上的短标题。 */
  title: string
  /** 列表里的一句话说明。 */
  hint: string
  /** 复制给 AI 的指令正文；末尾会由调用方附上原始数据。 */
  text: string
}

export const PROMPT_GROUP_LABELS: Record<PromptGroup, { title: string; hint: string }> = {
  analysis: {
    title: '数据分析',
    hint: '和周报区块一一对应，让 AI 接着往下分析',
  },
  portrait: {
    title: '俏皮画像',
    hint: '把数据变成一段人设速写，纯娱乐',
  },
}

const DATA_TAIL =
  '我会把原始数据以 JSON 贴在下面。请只依据数据里出现的事实作答，不要编造没给到的数字；' +
  '字段含义不清楚时先说明你的理解再分析。数据窗口按东八区自然日，不含今天，金币流水为 T+1。'

export const REPORT_PROMPTS: readonly ReportPrompt[] = [
  /* ---------------- 数据分析：与页面区块对齐 ---------------- */
  {
    id: 'recap',
    group: 'analysis',
    title: '一句话复盘',
    hint: '总结、亮点、待改进各来一段',
    text:
      '你是我的创作教练。请根据这份周报数据，先用一句话概括这段时间我的创作状态，' +
      '然后给出三个亮点和三个可以改进的地方。每条都要引用数据里的具体数字或事件，' +
      '不要写空泛的鼓励。最后给一句下周最值得做的小改变。' +
      DATA_TAIL,
  },
  {
    id: 'rhythm',
    group: 'analysis',
    title: '创作节奏诊断',
    hint: '发帖时段、连续活跃与断档',
    text:
      '请分析我的创作节奏：一周里哪几天产出最高、集中在东八区什么时段、最长连续活跃多少天、' +
      '有没有明显的断档。结合每日发帖 / 评论与收到的回复，判断这个节奏是不是在透支，' +
      '并给出一条更省力的调整建议。' +
      DATA_TAIL,
  },
  {
    id: 'content',
    group: 'analysis',
    title: '内容表现拆解',
    hint: '标题、正文与回复的关系',
    text:
      '请阅读我每篇帖子的标题、正文与回复数，找出哪些主题或写法更容易引发讨论，' +
      '哪些几乎没人回。归纳两三条可复用的选题 / 写法规律，每条都举出数据里的具体帖子作例子。' +
      '不要评价观点对错，只看传播效果。' +
      DATA_TAIL,
  },
  {
    id: 'relation',
    group: 'analysis',
    title: '互动关系解读',
    hint: '谁在和我来往、亲密度怎么排',
    text:
      '请根据通知与粉丝数据，列出和我互动最多的人、互动是单向还是双向、哪些人值得我主动回关。' +
      '按「值得深聊 / 保持联系 / 顺其自然」把 Top 互动对象分三档，并说明每档的判断依据。' +
      DATA_TAIL,
  },
  {
    id: 'coins',
    group: 'analysis',
    title: '金币收支体检',
    hint: '钱花在哪、省了多少、值不值',
    text:
      '请帮我做一次金币体检：收入与支出各主要来自哪些原因，净收益是正是负，' +
      '折扣为我省下了多少，溢价支出又花在了哪。指出一笔最值得保留的花费和一笔最该省的花费，' +
      '都给出数据依据。' +
      DATA_TAIL,
  },
  {
    id: 'growth',
    group: 'analysis',
    title: '徽章成长路径',
    hint: '这周拿到了什么、下一步冲什么',
    text:
      '请结合等级、新徽章与佩戴情况，描述我这周的账号成长。挑一枚最有含金量的新徽章' +
      '说明它为什么难拿，再根据我已获得的徽章推测我可能偏好的玩法方向。' +
      '数据里没有的判定条件不要猜，直接说不知道。' +
      DATA_TAIL,
  },

  /* ---------------- 俏皮画像：娱乐向 ---------------- */
  {
    id: 'persona',
    group: 'portrait',
    title: '创作者人设卡',
    hint: '一张能发出去的角色卡',
    text:
      '根据这份周报，给我画一张「创作者人设卡」：一个职业称号、三个关键词、一句口头禅、' +
      '一件随身道具，以及一条隐藏技能。每一条都要能在数据里找到出处，' +
      '并在括号里注明对应的是哪项数据。语气俏皮一点，但别夸张到失真。' +
      DATA_TAIL,
  },
  {
    id: 'mbti',
    group: 'portrait',
    title: '创作人格速写',
    hint: '正经地胡说八道型 MBTI',
    text:
      '请按 MBTI 的四字母格式给我编一个「创作人格」，四个字母各自用数据里的一项行为解释，' +
      '例如发帖时段、互动主动性、金币使用习惯、题材跨度。最后补一句「同类创作者最容易踩的坑」。' +
      '要像模像样，但明确说明这是娱乐推断，不是心理测评。' +
      DATA_TAIL,
  },
  {
    id: 'gamecard',
    group: 'portrait',
    title: '游戏角色卡',
    hint: '职业 / 属性 / 技能全配齐',
    text:
      '把这份周报变成一个游戏角色卡：职业、等级、四项属性（创作力 / 社交力 / 财运 / 续航，' +
      '各用数据给一个合理数值）、一个主动技能、一个被动技能、一个终极奥义。' +
      '技能名要中二又好笑，效果描述必须对应真实数据，例如连续活跃天数或总收入。' +
      DATA_TAIL,
  },
  {
    id: 'roast',
    group: 'portrait',
    title: '温柔吐槽向',
    hint: '朋友嘴替式毒舌，点到为止',
    text:
      '用老朋友的口吻，根据这份周报 gently 吐槽我：挑三件数据里最有梗的事（比如深夜发帖、' +
      '金币花在奇怪的地方、某天突然高产）各写一句。要损得准、读起来好笑，' +
      '最后一句必须把我夸回来。不要人身攻击，只调侃数据里的事实。' +
      DATA_TAIL,
  },
  {
    id: 'oneliner',
    group: 'portrait',
    title: '一句话画像',
    hint: '三十字以内，适合当签名',
    text:
      '请用不超过三十个字，把这份周报里的我写成一句「人物画像」签名。' +
      '要求同时体现我的创作习惯和一种性格气质，读起来像一句梗，不要出现具体数字。' +
      '再附一句二十字以内的解释，说明这句话对应数据里的什么。' +
      DATA_TAIL,
  },
]

/** 按分组取指示词。 */
export function promptsOfGroup(group: PromptGroup): ReportPrompt[] {
  return REPORT_PROMPTS.filter((prompt) => prompt.group === group)
}

/**
 * 一键复制的完整文本：指令正文 + 分隔线 + 完整原始数据。
 * 数据用 serializeFullReport 的带口径说明的信封，AI 不需要额外背景。
 */
export function buildHandoffText(prompt: ReportPrompt, report: UserReport): string {
  return [
    prompt.text,
    '',
    '---',
    '',
    '以下是我的 2libra 创作周报原始数据（JSON，未做派生统计）：',
    '',
    '```json',
    serializeFullReport(report),
    '```',
  ].join('\n')
}
