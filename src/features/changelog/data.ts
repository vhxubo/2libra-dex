export type ChangelogKind = 'feature' | 'data' | 'fix'

export const CHANGELOG_KIND_LABELS: Record<ChangelogKind, string> = {
  feature: '功能更新',
  data: '数据更新',
  fix: '问题修复',
}

export interface ChangelogEntry {
  /** 更新日期（YYYY-MM-DD），同一天的多条更新会合并展示。 */
  date: string
  kind: ChangelogKind
  title: string
  changes: readonly string[]
}

export interface ChangelogDay {
  date: string
  updates: readonly ChangelogEntry[]
}

/**
 * 更新记录：涵盖功能、修复与数据变更，按日期从新到旧排列，同一天合并为一张卡片。
 * 以后有更新时（包括只更新 badges.json / pandora.json 的数据更新）在数组顶部加一条今天的记录即可，
 * 不需要维护版本号；页脚与离线缓存都自动取最新更新日期。
 */
export const CHANGELOG: readonly ChangelogEntry[] = [
  {
    date: '2026-12-07',
    kind: 'fix',
    title: '互动明细改为按账号按天缓存',
    changes: [
      '「慷慨解囊」「温暖的人」「观点不错」三块明细改为每个账号每天只请求一次，当天再次打开详情直接读缓存，不再重新扫描流水。',
      '缓存写入 localStorage 并按用户名隔离，刷新标签页、重开浏览器、切到另一个标签页都能复用；换账号各拉各的，互不影响。',
      '缓存按自然日失效（跨零点重新拉取），而不是「距上次拉取满 24 小时」；过期数据先垫底展示，后台更新成功后再替换。',
      '统计未完成时关闭弹窗不再中断请求，重新打开接上同一次请求，避免反复重扫。',
    ],
  },
  {
    date: '2026-12-07',
    kind: 'fix',
    title: '打赏与表情明细只保留落点与对应表情',
    changes: [
      '金币流水的打赏支出只记录帖子或评论落点，没有被打赏人；移除「打赏最多的人」以及没有对象时的「未标注对象」占位。',
      '「温暖的人」同样只有落点，面板改为「❤️ 送到了哪」，只保留送出最多的地方。',
      '「观点不错」收到表情时流水带 from_user，仍可看到「谁给的最多」。',
      '两个表情面板只统计各自的 ❤️ / 👍，其他表情不计入，也不再展示「表情构成」——单一表情的构成只剩一行 100%。',
    ],
  },
  {
    date: '2026-12-07',
    kind: 'feature',
    title: '温暖的人、观点不错详情展示表态明细',
    changes: [
      '「温暖的人」详情新增「❤️ 送到了哪」：累计送出数量、去向构成与送出最多的地方。',
      '「观点不错」详情新增「👍 是谁给的」：累计收到数量、来源构成、收到最多的地方与谁给的最多。',
      '榜单里的用户名可直接点开 2libra 主页，帖子与评论可点回原文。',
      '上万条记录的账号会分段续拉并跨段合并，不再只统计最近几千笔；未扫完时说明覆盖比例。',
    ],
  },
  {
    date: '2026-12-07',
    kind: 'feature',
    title: '慷慨解囊详情展示打赏去向',
    changes: [
      '新增「打赏去向」面板：累计打赏、平均每笔、时间跨度，以及帖子 / 评论 / 文章的笔数与金额构成。',
      '按金币流水聚合消耗最多的帖子或评论及各自金额，登录后可查看。',
      '按需申请 read:economy 权限读取金币流水；数据为 T+1 口径，今天及未同步的打赏不计入。',
    ],
  },
  {
    date: '2026-12-07',
    kind: 'data',
    title: '按效果文本去重潘多拉事件',
    changes: [
      '数值不再参与去重：标题相同的事件视为同一效果，只保留最新一条。',
      '移除较旧的「金币池命中时获得的金币增加 2 倍」记录；潘多拉事件调整为 202 条，仍是 29 个事件组。',
    ],
  },
  {
    date: '2026-12-07',
    kind: 'data',
    title: '按效果去重潘多拉事件',
    changes: [
      '效果完全相同、仅稀有度不同的事件只保留最新一条，旧记录的稀有度随之淘汰。',
      '移除较旧的金色「多说多写」记录，保留较新的青铜版本；潘多拉事件调整为 203 条。',
    ],
  },
  {
    date: '2026-12-07',
    kind: 'feature',
    title: '潘多拉组内事件按数值排序',
    changes: [
      '展开分组后的事件明细改为按稀有度从高到低排列，同稀有度按数值从大到小。',
      '无数值的事件排在末尾，顶层分组排序保持不变。',
    ],
  },
  {
    date: '2026-12-07',
    kind: 'data',
    title: '清理重复的潘多拉事件',
    changes: [
      '移除重复的「回归起点」事件记录（旧文案那条），保留带金币与经验加成说明的完整版本。',
      '潘多拉事件由 205 条调整为 204 条，仍是 29 个事件组。',
    ],
  },
  {
    date: '2026-12-07',
    kind: 'data',
    title: '徽章与潘多拉事件数据更新',
    changes: [
      '潘多拉事件扩充至 205 条、29 个事件组，新增 15 组（闪闪光环、缝缝补补、小丑收集、招募行动等）。',
      '徽章数据同步刷新，仍为 34 条，meta.updatedAt 更新为 2026-12-07。',
      '新增本地数据导入脚本；数据更新同样计入当日更新记录。',
    ],
  },
  {
    date: '2026-12-07',
    kind: 'feature',
    title: '更新记录与按日期发布',
    changes: [
      '新增更新记录页面，导航栏与页脚可查看最近更新日期。',
      '离线缓存按最新更新日期隔离，当天有更新时自动刷新静态资源。',
      '移除数据来源展示，页脚改为中性的收录说明。',
    ],
  },
  {
    date: '2026-12-03',
    kind: 'feature',
    title: 'PWA 与图鉴体验优化',
    changes: [
      '支持 PWA 安装、离线回退与徽章图标本地缓存。',
      '图鉴默认按个人进展排序、每页 20 条，绝版徽章增加角标。',
      '修复令牌刷新导致的会话失效，收集者徽章标记为无法由常量量化。',
    ],
  },
  {
    date: '2026-12-02',
    kind: 'feature',
    title: '开放 API v1 与个人进展',
    changes: [
      'OAuth 对齐开放 API v1：PKCE S256、令牌加密保存在签名会话中。',
      '登录后可标记已获得徽章，并逐枚展示个人常量对应的达成进展。',
      '隐藏采集获得率与属性类型展示，简化筛选与排序规则。',
    ],
  },
  {
    date: '2026-10-30',
    kind: 'feature',
    title: '登录、GIF 工具与新徽章',
    changes: [
      '新增 2libra 账号登录与潘多拉事件页面。',
      'GIF 工具支持批量选择徽章、多种过渡效果、尺寸与背景设置。',
      '徽章数据新增「硅基认可」「忽冷忽热」，并开始展示数据更新时间。',
    ],
  },
  {
    date: '2026-10-19',
    kind: 'feature',
    title: '首次发布',
    changes: [
      '徽章图鉴：搜索、筛选、排序、分页与详情分享。',
      '浅色/深色主题切换，桌面与移动端自适应布局。',
    ],
  },
]

/** 按日期合并后的更新记录，供页面按天展示。 */
export const CHANGELOG_DAYS: readonly ChangelogDay[] = CHANGELOG.reduce<ChangelogDay[]>(
  (days, entry) => {
    const last = days[days.length - 1]
    if (last?.date === entry.date) {
      days[days.length - 1] = { date: last.date, updates: [...last.updates, entry] }
    } else {
      days.push({ date: entry.date, updates: [entry] })
    }
    return days
  },
  [],
)

/** 最近一次更新日期：页脚展示与 PWA 缓存隔离均取此值。 */
export const LATEST_UPDATED_AT = CHANGELOG[0].date

export const CHANGELOG_DAY_COUNT = CHANGELOG_DAYS.length
