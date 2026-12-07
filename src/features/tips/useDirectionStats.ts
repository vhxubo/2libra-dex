import { useCallback, useMemo } from 'react'
import type { RankMode } from '@/features/economy/format'
import {
  useActivityStats,
  type ActivityPerson,
  type ActivityStats,
  type ActivityStatsFailure,
  type ActivityTarget,
} from '@/features/economy/useActivityStats'
import {
  RANK_LIMIT,
  rankPeople,
  rankTargets,
  summarizeDirection,
  type DirectionSummary,
} from './directionSummary'

/** 四个方向：打赏支出 / 收到打赏 / 送出表情 / 收到表情。 */
export type DirectionId = 'tip_out' | 'tip_in' | 'reaction_out' | 'reaction_in'

/** 单个方向的派生数据。 */
export interface DirectionSide {
  id: DirectionId
  /** 榜单主指标：打赏看金币，表情看次数。 */
  mode: RankMode
  data: ActivityStats | null
  summary: DirectionSummary | null
  error: ActivityStatsFailure | null
  /** 落点排名（帖子 / 评论）。 */
  ranking: ActivityTarget[]
  /** 对手方排名：只有「收到」类有，支出侧为空。 */
  people: ActivityPerson[]
  refresh: () => void
}

export interface DirectionStatsState {
  sides: Record<DirectionId, DirectionSide>
  loading: boolean
  /** 页面级错误只看打赏侧：表情侧单独失败时由各自面板就地提示，不整页报错。 */
  error: ActivityStatsFailure | null
  progress: { scanned: number; total: number } | null
  refresh: () => void
}

interface ActivityState {
  data: ActivityStats | null
  error: ActivityStatsFailure | null
  refresh: () => void
}

function sideOf(
  id: DirectionId,
  mode: RankMode,
  state: ActivityState,
  limit: number,
): DirectionSide {
  const data = state.data
  return {
    id,
    mode,
    data,
    summary: data === null ? null : summarizeDirection(data),
    error: state.error,
    ranking: data === null ? [] : rankTargets(data, limit, mode),
    people: data === null ? [] : rankPeople(data, limit, mode),
    refresh: state.refresh,
  }
}

/**
 * 互动统计：打赏支出 / 收到打赏 / 送出表情 / 收到表情四份流水。
 *
 * 都走金币流水的公共数据层，各自按「账号 + 自然日」缓存，键分别是
 * `reward` / `reward_in` / `reaction_out` / `reaction_in`；与徽章详情里的面板共用同一份，
 * 先看面板再看页面不会重复扫描。
 */
export function useDirectionStats(enabled: boolean, limit = RANK_LIMIT): DirectionStatsState {
  const tipOut = useActivityStats(enabled, 'reward', null)
  const tipIn = useActivityStats(enabled, 'reward_in', null)

  /*
   * 表情两份流水等打赏侧落定后再拉：每一份流水自己会并发 5 页翻上游，
   * 四个方向一起开就是 20 个并发，容易被上游限流成「部分结果」。
   * 分两批总量不变，当天命中缓存后同样只扫一次。
   */
  const tipsSettled =
    (tipOut.data !== null || tipOut.error !== null) &&
    (tipIn.data !== null || tipIn.error !== null)
  const reactionOut = useActivityStats(enabled && tipsSettled, 'reaction_out', null)
  const reactionIn = useActivityStats(enabled && tipsSettled, 'reaction_in', null)

  // 排行榜每次渲染都要重排，按「数据 / 错误 / 刷新函数」缓存，避免切 tab 时重复排序
  const outData = tipOut.data
  const outError = tipOut.error
  const outRefresh = tipOut.refresh
  const inData = tipIn.data
  const inError = tipIn.error
  const inRefresh = tipIn.refresh
  const sentData = reactionOut.data
  const sentError = reactionOut.error
  const sentRefresh = reactionOut.refresh
  const receivedData = reactionIn.data
  const receivedError = reactionIn.error
  const receivedRefresh = reactionIn.refresh

  const sides = useMemo(
    () => ({
      tip_out: sideOf('tip_out', 'coins', { data: outData, error: outError, refresh: outRefresh }, limit),
      tip_in: sideOf('tip_in', 'coins', { data: inData, error: inError, refresh: inRefresh }, limit),
      reaction_out: sideOf(
        'reaction_out',
        'count',
        { data: sentData, error: sentError, refresh: sentRefresh },
        limit,
      ),
      reaction_in: sideOf(
        'reaction_in',
        'count',
        { data: receivedData, error: receivedError, refresh: receivedRefresh },
        limit,
      ),
    }),
    [
      outData,
      outError,
      outRefresh,
      inData,
      inError,
      inRefresh,
      sentData,
      sentError,
      sentRefresh,
      receivedData,
      receivedError,
      receivedRefresh,
      limit,
    ],
  )

  const refreshAll = useCallback(() => {
    outRefresh()
    inRefresh()
    sentRefresh()
    receivedRefresh()
  }, [outRefresh, inRefresh, sentRefresh, receivedRefresh])

  return {
    sides,
    loading:
      tipOut.loading || tipIn.loading || reactionOut.loading || reactionIn.loading,
    error: tipOut.error ?? tipIn.error,
    progress: tipOut.progress ?? tipIn.progress ?? reactionOut.progress ?? reactionIn.progress,
    refresh: refreshAll,
  }
}
