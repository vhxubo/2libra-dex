import { useMemo } from 'react'
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from '@tanstack/react-table'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { cn } from '@/lib/utils'
import { useOverflowTitle } from '@/lib/useOverflowTitle'
import { sortingStateFromKey, sortKeyFromSortingState } from '../query'
import type { BadgeRecord, SortKey } from '../types'
import { BadgeImage } from './BadgeImage'
import { BadgeProgressView } from './BadgeProgressView'
import { EarnedChip } from './EarnedChip'
import { LevelChip } from './LevelChip'
import type { BadgeProgress } from '../progressRules'

interface BadgeTableViewProps {
  items: BadgeRecord[]
  sort: SortKey
  onSortChange: (sort: SortKey) => void
  onOpen: (id: string) => void
  /** 登录用户的已获得徽章集合；非 null 时增加获得状态列。 */
  earnedIds: ReadonlySet<string> | null
  /** 逐徽章匹配结果；非 null 时增加进展列。 */
  progress: ReadonlyMap<string, BadgeProgress> | null
}

function BadgeNameCell({ badge }: { badge: BadgeRecord }) {
  const nameRef = useOverflowTitle<HTMLDivElement>(badge.name)
  const idRef = useOverflowTitle<HTMLDivElement>(badge.id)

  return (
    <div className="flex min-w-40 items-center gap-2.5">
      <BadgeImage
        src={badge.icon}
        alt={badge.name}
        className="size-8 shrink-0"
        iconClassName="size-4"
      />
      <div className="min-w-0">
        <div ref={nameRef} className="truncate font-medium text-foreground">
          {badge.name}
        </div>
        <div ref={idRef} className="truncate text-xs text-muted-foreground">
          {badge.id}
        </div>
      </div>
    </div>
  )
}

function ClampedTextCell({ text }: { text: string }) {
  const ref = useOverflowTitle<HTMLParagraphElement>(text)

  return (
    <p ref={ref} className="line-clamp-2 max-w-72 min-w-52 text-muted-foreground">
      {text}
    </p>
  )
}

/** 手机端列表项：把宽表压成单列，避免横向滚动。 */
function MobileRow({
  badge,
  earned,
  progress,
  onOpen,
}: {
  badge: BadgeRecord
  earned: boolean
  progress: BadgeProgress | null
  onOpen: (id: string) => void
}) {
  const nameRef = useOverflowTitle<HTMLDivElement>(badge.name)
  const idRef = useOverflowTitle<HTMLDivElement>(badge.id)

  return (
    <li>
      <div
        role="button"
        tabIndex={0}
        data-testid="badge-mobile-row"
        onClick={() => onOpen(badge.id)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            onOpen(badge.id)
          }
        }}
        className="flex cursor-pointer flex-col gap-2 rounded-xl border border-border bg-card p-3 transition-colors hover:border-primary/40 active:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        <div className="flex items-start gap-2.5">
          <BadgeImage
            src={badge.icon}
            alt={badge.name}
            className="size-9"
            iconClassName="size-4"
          />
          <div className="min-w-0 flex-1">
            <div ref={nameRef} className="truncate text-sm font-semibold">
              {badge.name}
            </div>
            <div ref={idRef} className="truncate font-mono text-xs text-muted-foreground">
              {badge.id}
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <LevelChip level={badge.level} />
            {earned && <EarnedChip />}
          </div>
        </div>
        <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
          {badge.condition}
        </p>
        {progress !== null && progress.status === 'measured' && (
          <BadgeProgressView progress={progress} />
        )}
      </div>
    </li>
  )
}

export function BadgeTableView({
  items,
  sort,
  onSortChange,
  onOpen,
  earnedIds,
  progress,
}: BadgeTableViewProps) {
  // TanStack Table 的可变实例 API 不支持编译器自动 memo；保持本组件逐次渲染。
  'use no memo'

  const columns = useMemo<ColumnDef<BadgeRecord>[]>(
    () => [
      {
        id: 'name',
        accessorKey: 'name',
        header: '徽章',
        enableSorting: true,
        cell: ({ row }) => <BadgeNameCell badge={row.original} />,
      },
      {
        id: 'level',
        accessorKey: 'level',
        header: '等级',
        enableSorting: false,
        cell: ({ row }) => <LevelChip level={row.original.level} />,
      },
      ...(earnedIds !== null
        ? [
            {
              id: 'earned',
              header: '获得状态',
              enableSorting: false,
              cell: ({ row }: { row: { original: BadgeRecord } }) =>
                earnedIds.has(row.original.id) ? (
                  <EarnedChip />
                ) : (
                  <span className="text-xs text-muted-foreground">未获得</span>
                ),
            } satisfies ColumnDef<BadgeRecord>,
          ]
        : []),
      ...(progress !== null
        ? [
            {
              id: 'progress',
              header: '我的进展',
              enableSorting: false,
              cell: ({ row }: { row: { original: BadgeRecord } }) => {
                const item = progress.get(row.original.id)
                // 无法由个人常量判断的徽章不展示进展，与卡片保持一致
                if (item === undefined || item.status === 'unmeasurable') {
                  return <span className="text-xs text-muted-foreground">—</span>
                }
                return (
                  <div className="w-36">
                    <BadgeProgressView progress={item} />
                  </div>
                )
              },
            } satisfies ColumnDef<BadgeRecord>,
          ]
        : []),
      {
        id: 'condition',
        accessorKey: 'condition',
        header: '获取条件',
        enableSorting: false,
        cell: ({ row }) => <ClampedTextCell text={row.original.condition} />,
      },
      {
        id: 'attr',
        accessorKey: 'attr',
        header: '属性 / 描述',
        enableSorting: false,
        cell: ({ row }) => <ClampedTextCell text={row.original.attr} />,
      },
      {
        id: 'actions',
        header: '',
        enableSorting: false,
        cell: ({ row }) => (
          <Button
            variant="ghost"
            size="icon"
            aria-label={`查看 ${row.original.name} 详情`}
            onClick={() => onOpen(row.original.id)}
          >
            <ChevronRight aria-hidden />
          </Button>
        ),
      },
    ],
    [onOpen, earnedIds, progress],
  )

  const sorting: SortingState = sortingStateFromKey(sort)

  // 已通过 use no memo 隔离自动记忆化；实例仅在本组件内读取。
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data: items,
    columns,
    state: { sorting },
    onSortingChange: (updater) => {
      const next = typeof updater === 'function' ? updater(sorting) : updater
      onSortChange(sortKeyFromSortingState(next))
    },
    manualSorting: true,
    getCoreRowModel: getCoreRowModel(),
  })

  return (
    <>
      <ul data-testid="badge-mobile-list" className="flex flex-col gap-2 sm:hidden">
        {items.map((badge) => (
          <MobileRow
            key={badge.id}
            badge={badge}
            earned={earnedIds?.has(badge.id) ?? false}
            progress={progress?.get(badge.id) ?? null}
            onOpen={onOpen}
          />
        ))}
      </ul>

      <div className="hidden overflow-hidden rounded-xl border border-border bg-card sm:block">
        <Table className="min-w-[960px]">
          <TableHeader>
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
                  const canSort = header.column.getCanSort()
                  const sorted = header.column.getIsSorted()
                  return (
                    <TableHead
                      key={header.id}
                      aria-sort={
                        sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined
                      }
                    >
                      {canSort ? (
                        <button
                          type="button"
                          onClick={header.column.getToggleSortingHandler()}
                          className={cn(
                            'inline-flex items-center gap-1 rounded text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                            sorted ? 'font-semibold text-foreground' : 'hover:text-foreground',
                          )}
                        >
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          {sorted === 'asc' ? (
                            <ArrowUp className="size-3.5" aria-hidden />
                          ) : sorted === 'desc' ? (
                            <ArrowDown className="size-3.5" aria-hidden />
                          ) : (
                            <ArrowUpDown className="size-3.5 opacity-60" aria-hidden />
                          )}
                        </button>
                      ) : (
                        flexRender(header.column.columnDef.header, header.getContext())
                      )}
                    </TableHead>
                  )
                })}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {table.getRowModel().rows.map((row) => (
              <TableRow key={row.id} data-testid="badge-row">
                {row.getVisibleCells().map((cell) => (
                  <TableCell key={cell.id}>
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  )
}
