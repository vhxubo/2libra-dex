/**
 * 沟通关系网络：自己在正中间，互动对象按亲密度围成一圈。
 *
 * 视觉编码（越靠内越亲密）：
 * - 头像尺寸随亲密度线性放大（24 → 56px）；
 * - 6 人以内单圈（半径 170）；更多人分两圈（内圈 4 人 132、外圈 200），
 *   圈内再按亲密度把半径收紧最多 14px；
 * - 连线粗细与不透明度同步增加，亲密度 ≥ 70 的连线带流动动画。
 *
 * 使用 React Flow 只为了布局 / 缩放 / 平移，节点不可拖动，避免误操作打乱关系图。
 */
import { useMemo } from 'react'
import {
  Background,
  Controls,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { Avatar } from '@/components/Avatar'
import { profileUrl } from '@/features/economy/format'
import { cn } from '@/lib/utils'
import type { IntimatePerson } from '../derive'
import { EmptyHint } from './Cards'

interface PersonNodeData extends Record<string, unknown> {
  username: string | null
  avatarUrl: string | null
  isPro: boolean
  intimacy: number
  size: number
  isSelf: boolean
  tier: string | null
  /** 贴近画布上下边缘时把名字放到头像内侧，避免被裁掉。 */
  labelAbove: boolean
}

type PersonFlowNode = Node<PersonNodeData, 'person'>

function PersonNode({ data }: NodeProps<PersonFlowNode>) {
  const avatar = (
    <span
      className={cn(
        'relative block rounded-full transition-transform duration-200',
        data.isSelf ? 'ring-2 ring-primary ring-offset-2 ring-offset-card' : 'ring-1 ring-border',
      )}
      style={{ width: data.size, height: data.size }}
    >
      <Avatar
        src={data.avatarUrl}
        seed={data.username ?? 'self'}
        alt={data.isSelf ? '我' : (data.username ?? '用户')}
        className="size-full"
        pro={data.isPro}
      />
      {!data.isSelf && data.intimacy >= 70 && (
        <span
          aria-hidden
          className="absolute -top-1 -right-1 size-2.5 rounded-full border border-card bg-primary"
        />
      )}
    </span>
  )

  return (
    <div className="relative" style={{ width: data.size, height: data.size }}>
      <Handle type="target" position={Position.Top} style={{ ...CENTER_HANDLE, top: data.size / 2 }} />
      {data.isSelf || data.username === null ? (
        <span title={data.isSelf ? '我' : '未署名用户'}>{avatar}</span>
      ) : (
        <a
          href={profileUrl(data.username)}
          target="_blank"
          rel="noreferrer noopener"
          title={`@${data.username}${data.tier === null ? '' : ` · ${data.tier}`} · 亲密度 ${data.intimacy}`}
          className="block rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card"
        >
          {avatar}
        </a>
      )}
      <div
        className={cn(
          'pointer-events-none absolute left-1/2 flex w-24 -translate-x-1/2 flex-col items-center gap-0.5 text-center',
          data.labelAbove ? 'bottom-full mb-1' : 'top-full mt-1',
        )}
      >
        <span
          className={cn(
            'max-w-20 truncate rounded bg-card/90 px-1 text-[11px] leading-tight',
            data.isSelf ? 'font-semibold text-foreground' : 'text-muted-foreground',
          )}
        >
          {data.isSelf ? '我' : data.username === null ? '匿名' : `@${data.username}`}
        </span>
        {!data.isSelf && data.tier !== null && data.intimacy >= 40 && (
          <span className="rounded bg-card/90 px-1 text-[10px] leading-tight text-muted-foreground">
            {data.tier}
          </span>
        )}
      </div>
      <Handle type="source" position={Position.Top} style={{ ...CENTER_HANDLE, top: data.size / 2 }} />
    </div>
  )
}

/** 把连线端点钉在头像中心，而不是节点外框的上下边。 */
const CENTER_HANDLE = {
  left: '50%',
  transform: 'translate(-50%, -50%)',
  width: 1,
  height: 1,
  minWidth: 1,
  minHeight: 1,
  border: 0,
  background: 'transparent',
  pointerEvents: 'none',
  opacity: 0,
} as const

const NODE_TYPES = { person: PersonNode }
const MAX_NODES = 10
const SELF_SIZE = 68
const SINGLE_RING = 155
const INNER_RING = 120
const OUTER_RING = 185
const INNER_CAPACITY = 4

function ringPosition(count: number, index: number): { radius: number; angle: number } {
  const full = Math.PI * 2
  if (count <= 6) {
    return { radius: SINGLE_RING, angle: (index / count) * full - Math.PI / 2 }
  }
  if (index < INNER_CAPACITY) {
    return { radius: INNER_RING, angle: (index / INNER_CAPACITY) * full - Math.PI / 2 }
  }
  const outerCount = count - INNER_CAPACITY
  const outerIndex = index - INNER_CAPACITY
  return {
    radius: OUTER_RING,
    angle: (outerIndex / outerCount) * full - Math.PI / 2 + Math.PI / (outerCount * 2),
  }
}

function layout(people: IntimatePerson[], self: { username: string; avatarUrl: string | null; isPro: boolean }) {
  const top = people.slice(0, MAX_NODES)
  const nodes: PersonFlowNode[] = [
    {
      id: 'self',
      type: 'person',
      position: { x: -SELF_SIZE / 2, y: -SELF_SIZE / 2 },
      data: {
        username: self.username,
        avatarUrl: self.avatarUrl,
        isPro: self.isPro,
        intimacy: 100,
        size: SELF_SIZE,
        isSelf: true,
        tier: null,
        labelAbove: false,
      },
      draggable: false,
    },
  ]
  const edges: Edge[] = []

  top.forEach((person, index) => {
    const ring = ringPosition(top.length, index)
    const radius = ring.radius + (1 - person.intimacy / 100) * 14
    const angle = ring.angle
    const size = Math.round(24 + (person.intimacy / 100) * 32)
    nodes.push({
      id: person.key,
      type: 'person',
      position: {
        x: Math.cos(angle) * radius - size / 2,
        y: Math.sin(angle) * radius - size / 2,
      },
      data: {
        username: person.username,
        avatarUrl: person.avatarUrl,
        isPro: person.isPro,
        intimacy: person.intimacy,
        size,
        isSelf: false,
        tier: person.tier,
        labelAbove: Math.abs(Math.sin(angle)) > 0.4,
      },
      draggable: false,
    })
    edges.push({
      id: `self-${person.key}`,
      source: 'self',
      target: person.key,
      type: 'straight',
      animated: person.intimacy >= 70,
      style: {
        stroke: 'var(--color-primary)',
        strokeWidth: 1 + person.intimacy / 22,
        opacity: 0.22 + person.intimacy / 150,
      },
    })
  })

  return { nodes, edges }
}

export function RelationshipNetwork({
  people,
  self,
}: {
  people: IntimatePerson[]
  self: { username: string; avatarUrl: string | null; isPro: boolean }
}) {
  const { username, avatarUrl, isPro } = self
  const graph = useMemo(
    () => layout(people, { username, avatarUrl, isPro }),
    [people, username, avatarUrl, isPro],
  )

  if (people.length === 0) {
    return <EmptyHint>还没有互动对象。有人回复、@ 你或打赏后，这里会长出关系网。</EmptyHint>
  }

  return (
    <div className="space-y-2">
      <div className="h-[480px] w-full overflow-hidden rounded-xl border border-border bg-muted/10">
        <ReactFlow
          nodes={graph.nodes}
          edges={graph.edges}
          nodeTypes={NODE_TYPES}
          fitView
          fitViewOptions={{ padding: 0.18, minZoom: 0.85, maxZoom: 1.1 }}
          minZoom={0.4}
          maxZoom={1.6}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          zoomOnScroll={false}
          zoomOnPinch={false}
          panOnScroll={false}
          preventScrolling={false}
          proOptions={{ hideAttribution: true }}
          aria-label="互动关系网络"
        >
          <Background gap={20} size={1} color="var(--color-border)" />
          <Controls
            showZoom
            showFitView
            showInteractive={false}
            className="!rounded-lg !border !border-border !bg-card !shadow-sm"
          />
        </ReactFlow>
      </div>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
        <span>头像越大、连线越短 = 亲密度越高</span>
        <span className="inline-flex items-center gap-1">
          <span className="h-px w-5 bg-primary" aria-hidden />
          细线点头之交
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-0.5 w-5 bg-primary" aria-hidden />
          粗线常来往
        </span>
      </p>
    </div>
  )
}
