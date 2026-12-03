import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Database, Film, RefreshCw, SearchX, Sparkles, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Pagination } from '@/components/Pagination'
import { useAuth } from '@/features/auth/AuthContext'
import { BadgeCard } from './components/BadgeCard'
import { BadgeDetailDialog } from './components/BadgeDetailDialog'
import { BadgeTableView } from './components/BadgeTableView'
import { BadgeToolbar } from './components/BadgeToolbar'
import {
  BADGES,
  BADGE_COUNT,
  BADGE_UPDATED_AT,
  LEVEL_COUNTS,
} from './data'
import { filterBadges, sortBadges } from './query'
import { evaluateBadgeProgress } from './progressRules'
import { useEarnedBadges } from './useEarnedBadges'
import { useUserProgress } from './useUserProgress'
import { useOverflowTitle } from '@/lib/useOverflowTitle'
import {
  badgeStateToSearchParams,
  DEFAULT_URL_STATE,
  parseBadgeSearchParams,
  type BadgeUrlState,
} from './urlState'
import type { BadgeLevel, CardIconMode, EarnedFilter, SortKey, ViewMode } from './types'
import { PAGE_SIZE_OPTIONS } from './types'

const DEFAULT_PAGE_SIZE: number = PAGE_SIZE_OPTIONS[0]

function useBadgeUrlState() {
  const [searchParams, setSearchParams] = useSearchParams()
  const state = useMemo(() => parseBadgeSearchParams(searchParams), [searchParams])

  const update = useCallback(
    (patch: Partial<BadgeUrlState>, replace = false) => {
      setSearchParams(
        (prev) =>
          badgeStateToSearchParams({ ...parseBadgeSearchParams(prev), ...patch }),
        { replace },
      )
    },
    [setSearchParams],
  )

  return [state, update] as const
}

function EmptyState({ onClear }: { onClear: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border bg-card px-6 py-16 text-center">
      <SearchX className="size-8 text-muted-foreground" aria-hidden />
      <p className="font-medium">没有匹配的徽章</p>
      <p className="text-sm text-muted-foreground">试试调整搜索关键词或筛选条件。</p>
      <Button variant="outline" onClick={onClear}>
        清空筛选
      </Button>
    </div>
  )
}

interface FilterChipsProps {
  state: BadgeUrlState
  earnedAvailable: boolean
  onRemove: (patch: Partial<BadgeUrlState>) => void
  onClearAll: () => void
}

function ChipLabel({ label }: { label: string }) {
  const ref = useOverflowTitle<HTMLSpanElement>(label)

  return (
    <span ref={ref} className="min-w-0 truncate">
      {label}
    </span>
  )
}

function FilterChips({ state, earnedAvailable, onRemove, onClearAll }: FilterChipsProps) {
  const chips: { key: string; label: string; remove: () => void }[] = []

  if (state.q.trim()) {
    chips.push({
      key: 'q',
      label: `搜索:${state.q.trim()}`,
      remove: () => onRemove({ q: '' }),
    })
  }
  state.levels.forEach((level) => {
    chips.push({
      key: `level-${level}`,
      label: `等级 ${level}`,
      remove: () =>
        onRemove({ levels: state.levels.filter((item) => item !== level) }),
    })
  })
  // 未登录时获得状态筛选不生效，也不展示对应标签
  if (state.earned !== 'all' && earnedAvailable) {
    chips.push({
      key: 'earned',
      label: state.earned === 'owned' ? '已获得' : '未获得',
      remove: () => onRemove({ earned: 'all' }),
    })
  }

  if (chips.length === 0) return null

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {chips.map((chip) => (
        <span
          key={chip.key}
          className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-full border border-border bg-card py-1 pl-2.5 pr-1 text-xs text-muted-foreground"
        >
          <ChipLabel label={chip.label} />
          <button
            type="button"
            onClick={chip.remove}
            aria-label={`移除筛选条件:${chip.label}`}
            className="shrink-0 rounded-full p-0.5 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="size-3" aria-hidden />
          </button>
        </span>
      ))}
      <Button variant="ghost" size="sm" onClick={onClearAll}>
        清空筛选
      </Button>
    </div>
  )
}

export default function BadgeDexPage() {
  const [state, update] = useBadgeUrlState()
  const { login } = useAuth()
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE)
  // 制作动图的多选状态只存在于页面内，不进 URL；顺序即点击顺序
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const navigate = useNavigate()
  const {
    earnedIds,
    enabled: earnedEnabled,
    loading: earnedLoading,
    error: earnedError,
    lastUpdated: earnedLastUpdated,
    refresh,
  } = useEarnedBadges()
  // 进展只用于卡片/表格/详情的逐徽章展示与默认排序，不再有独立汇总卡片。
  const {
    constants: progressConstants,
    loading: progressLoading,
    error: progressError,
    errorMessage: progressErrorMessage,
    unauthorized: progressUnauthorized,
    lastUpdated: progressLastUpdated,
    refresh: refreshProgress,
  } = useUserProgress()
  const refreshAll = useCallback(() => {
    void refresh()
    void refreshProgress()
  }, [refresh, refreshProgress])
  const dataBusy = earnedLoading || progressLoading
  const dataFailed = earnedError || progressError
  const earnedRetained = earnedError && earnedIds !== null
  const retainedFailure =
    earnedRetained || (progressError && progressConstants !== null && !earnedRetained)
  const lastUpdated = Math.max(earnedLastUpdated ?? 0, progressLastUpdated ?? 0) || null
  const ownedCount = useMemo(
    () => (earnedIds === null ? 0 : BADGES.filter((badge) => earnedIds.has(badge.id)).length),
    [earnedIds],
  )
  // 个人常量 → 每枚徽章逐条匹配结果；只有常量拉取成功后才展示进展。
  const badgeProgress = useMemo(() => {
    if (progressConstants === null) return null
    return new Map(
      BADGES.map((badge) => [
        badge.id,
        evaluateBadgeProgress(badge.id, progressConstants.values, progressConstants.labels),
      ]),
    )
  }, [progressConstants])

  const filtered = useMemo(
    () =>
      filterBadges(BADGES, {
        q: state.q,
        levels: state.levels,
        earned: state.earned,
        earnedIds,
      }),
    [state.q, state.levels, state.earned, earnedIds],
  )
  const sorted = useMemo(
    () => sortBadges(filtered, state.sort, badgeProgress),
    [filtered, state.sort, badgeProgress],
  )

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize))
  const currentPage = Math.min(state.page, totalPages)

  // URL 页码超出范围时（例如分享的链接带了过大的 page）回正到最后一页
  useEffect(() => {
    if (currentPage !== state.page) {
      update({ page: currentPage })
    }
  }, [currentPage, state.page, update])

  const pageItems = useMemo(
    () => sorted.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    [sorted, currentPage, pageSize],
  )

  const activeBadge = state.badgeId ? BADGES.find((badge) => badge.id === state.badgeId) : undefined
  const handleQueryChange = useCallback(
    (q: string) => update({ q, page: 1 }, true),
    [update],
  )
  const handleToggleLevel = useCallback(
    (level: BadgeLevel) =>
      update({
        levels: state.levels.includes(level)
          ? state.levels.filter((item) => item !== level)
          : [...state.levels, level],
        page: 1,
      }),
    [update, state.levels],
  )
  const handleEarnedChange = useCallback(
    (earned: EarnedFilter) => update({ earned, page: 1 }),
    [update],
  )
  const handleSortChange = useCallback(
    (sort: SortKey) => update({ sort, page: 1 }),
    [update],
  )
  const handleViewChange = useCallback(
    (view: ViewMode) => {
      update({ view })
      // 选择模式只支持卡片视图，切到表格时退出
      if (view === 'table') setSelectMode(false)
    },
    [update],
  )
  const handleIconModeChange = useCallback(
    (iconMode: CardIconMode) => update({ iconMode }),
    [update],
  )
  const handleToggleSelectMode = useCallback(() => {
    setSelectMode((prev) => {
      if (!prev) {
        // 从表格视图发起时切回卡片视图，保证选择交互可用
        update({ view: 'card' })
      }
      return !prev
    })
  }, [update])
  const handleToggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    )
  }, [])
  const handlePageSizeChange = useCallback(
    (size: number) => {
      setPageSize(size)
      update({ page: 1 })
    },
    [update],
  )
  const handleClearFilters = useCallback(
    () =>
      update({
        ...DEFAULT_URL_STATE,
        view: state.view,
        sort: state.sort,
        iconMode: state.iconMode,
      }),
    [update, state.view, state.sort, state.iconMode],
  )
  const handleRemoveFilter = useCallback(
    (patch: Partial<BadgeUrlState>) => update({ ...patch, page: 1 }),
    [update],
  )

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:py-8">
      <header className="mb-5">
        <h1 className="text-xl font-bold tracking-tight sm:text-2xl">徽章图鉴</h1>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm text-muted-foreground">
          <span>已收录 {BADGE_COUNT} 枚徽章，不构成完整官方图鉴。</span>
          <span>数据更新于 {BADGE_UPDATED_AT}。</span>
          <Link
            to="/sources"
            className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-border bg-muted px-2 py-0.5 text-xs font-medium text-foreground transition-colors hover:border-primary/50 hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            <Database className="size-3.5" aria-hidden />
            数据来源
          </Link>
        </p>
      </header>

      <BadgeToolbar
        q={state.q}
        levels={state.levels}
        earned={state.earned}
        earnedAvailable={earnedIds !== null}
        ownedCount={ownedCount}
        totalCount={BADGE_COUNT}
        sort={state.sort}
        view={state.view}
        iconMode={state.iconMode}
        levelCounts={LEVEL_COUNTS}
        onQueryChange={handleQueryChange}
        onToggleLevel={handleToggleLevel}
        onEarnedChange={handleEarnedChange}
        onSortChange={handleSortChange}
        onViewChange={handleViewChange}
        onIconModeChange={handleIconModeChange}
        selectMode={selectMode}
        selectedCount={selectedIds.length}
        onToggleSelectMode={handleToggleSelectMode}
      />

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <p data-testid="result-count" className="shrink-0 whitespace-nowrap text-sm text-muted-foreground" aria-live="polite">
          共 <span className="font-semibold tabular-nums text-foreground">{sorted.length}</span> 枚徽章
        </p>
        {earnedEnabled && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {earnedIds !== null ? (
              <p data-testid="owned-count" className="shrink-0 whitespace-nowrap text-sm text-muted-foreground">
                你已获得{' '}
                <span className="font-semibold tabular-nums text-foreground">{ownedCount}</span> 枚
              </p>
            ) : dataFailed ? (
              <p data-testid="earned-error" role="status" className="text-sm text-destructive">
                获得状态获取失败
              </p>
            ) : (
              <p className="text-sm text-muted-foreground" aria-live="polite">
                正在获取获得状态…
              </p>
            )}
            <Button
              variant="ghost"
              size="sm"
              data-testid="refresh-earned"
              disabled={dataBusy}
              title="同时刷新获得状态和个人进展"
              onClick={refreshAll}
              className="h-8 gap-1.5 px-2"
            >
              <RefreshCw className={`size-3.5 ${dataBusy ? 'animate-spin' : ''}`} aria-hidden />
              {dataBusy ? '获取中…' : dataFailed ? '重试获取' : '刷新获得状态'}
            </Button>
            {retainedFailure && (
              <p data-testid="earned-error" role="status" className="text-sm text-destructive">
                刷新失败，保留上次结果
              </p>
            )}
            {progressUnauthorized && (
              <>
                <p data-testid="progress-unauthorized" role="status" className="text-sm text-destructive">
                  {progressErrorMessage ?? '登录已过期'}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  data-testid="relogin"
                  className="h-8"
                  onClick={() => void login().catch(() => {})}
                >
                  重新登录
                </Button>
              </>
            )}
            {lastUpdated !== null && (
              <p data-testid="user-data-updated" className="whitespace-nowrap text-xs text-muted-foreground">
                个人数据更新于{' '}
                {new Date(lastUpdated).toLocaleTimeString('zh-CN', {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </p>
            )}
          </div>
        )}
        <FilterChips
          state={state}
          earnedAvailable={earnedIds !== null}
          onRemove={handleRemoveFilter}
          onClearAll={handleClearFilters}
        />
      </div>

      <div className="mt-4">
        {sorted.length === 0 ? (
          <EmptyState onClear={handleClearFilters} />
        ) : state.view === 'card' ? (
          <div
            data-testid="badge-grid"
            className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
          >
            {pageItems.map((badge) => (
              <BadgeCard
                key={badge.id}
                badge={badge}
                onOpen={(id) => update({ badgeId: id })}
                selectMode={selectMode}
                selected={selectedIds.includes(badge.id)}
                onToggleSelect={handleToggleSelect}
                iconMode={state.iconMode}
                earned={earnedIds?.has(badge.id) ?? false}
                progress={badgeProgress?.get(badge.id) ?? null}
              />
            ))}
          </div>
        ) : (
          <BadgeTableView
            items={pageItems}
            sort={state.sort}
            onSortChange={handleSortChange}
            onOpen={(id) => update({ badgeId: id })}
            earnedIds={earnedIds}
            progress={badgeProgress}
          />
        )}
      </div>

      {sorted.length > 0 && (
        <div className="mt-6">
          <Pagination
            page={currentPage}
            totalPages={totalPages}
            onPageChange={(page) => update({ page })}
            pageSize={pageSize}
            pageSizeOptions={PAGE_SIZE_OPTIONS}
            onPageSizeChange={handlePageSizeChange}
          />
        </div>
      )}

      {selectMode && (
        <div className="fixed inset-x-0 bottom-4 z-40 flex justify-center px-4">
          <div className="flex items-center gap-3 rounded-full border border-border bg-card/95 py-2 pl-5 pr-2 shadow-lg backdrop-blur">
            <Film className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <p className="text-sm" aria-live="polite">
              已选{' '}
              <span className="font-semibold tabular-nums text-foreground">
                {selectedIds.length}
              </span>{' '}
              枚徽章
            </p>
            <Button
              variant="ghost"
              size="sm"
              disabled={selectedIds.length === 0}
              onClick={() => setSelectedIds([])}
            >
              清空
            </Button>
            <Button
              size="sm"
              disabled={selectedIds.length < 2}
              onClick={() => navigate('/gif-maker', { state: { badgeIds: selectedIds, iconMode: state.iconMode } })}
              className="gap-1.5"
            >
              <Sparkles className="size-3.5" aria-hidden />
              生成 GIF
            </Button>
          </div>
        </div>
      )}

      <BadgeDetailDialog
        open={state.badgeId !== null}
        badge={activeBadge}
        badgeId={state.badgeId}
        iconMode={state.iconMode}
        earned={activeBadge !== undefined && earnedIds?.has(activeBadge.id) === true}
        progress={
          activeBadge === undefined ? null : badgeProgress?.get(activeBadge.id) ?? null
        }
        onOpenChange={(open) => {
          if (!open) update({ badgeId: null })
        }}
      />
    </div>
  )
}
