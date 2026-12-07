import { useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
} from 'd3-force'
import type { Force, Simulation, SimulationLinkDatum, SimulationNodeDatum } from 'd3-force'
import {
  ArrowUpRight,
  ChevronDown,
  CircleDot,
  Filter,
  Flame,
  GitBranch,
  Lock,
  Maximize2,
  Minus,
  Move,
  Plus,
  RefreshCw,
  ScanLine,
  Search,
  Shapes,
  Star,
  StickyNote,
  TriangleAlert,
  Waypoints,
  X,
} from 'lucide-react'
import { loadDossier, loadGraph, saveDossierNotes, type ClosenessTier, type Dossier, type DossierEvent, type GraphData, type GraphEdge, type GraphNode, type ProfileAccount } from './db'
import { maskHandle } from './privacy'

type SimNode = GraphNode & SimulationNodeDatum
type SimLink = SimulationLinkDatum<SimNode> & {
  source: SimNode | string
  target: SimNode | string
  mutual: boolean
  restDistance?: number
}
type Transform = { x: number; y: number; k: number }
type Size = { width: number; height: number }
type NodeVisibility = { following: boolean; followers: boolean; mutual: boolean }
type GlobalFilters = NodeVisibility & { enabled: boolean; connectProfiles: boolean }

const ALL_VISIBLE: NodeVisibility = { following: true, followers: true, mutual: true }
const DEFAULT_GLOBAL_FILTERS: GlobalFilters = {
  enabled: false,
  following: false,
  followers: false,
  mutual: true,
  connectProfiles: false,
}

const FOLLOWING = '#2f6a4a'
const FOLLOWER = '#b04f3c'
const MUTUAL = '#b58a4c'
const INK = '#17181b'
const MUTED = '#9b9da3'
const SURFACE = '#fbfbfa'
const GRID = '#eceef0'
const FREE_MODE_KEY = 'argos.graph.freeMode'
const FREE_POSITIONS_KEY = 'argos.graph.positions.v1'
const NODE_SCALE_KEY = 'argos.graph.nodeScale.v1'
const CLOSENESS_MODE_KEY = 'argos.graph.closeness.v1'
const CLOSENESS_SCOPE_KEY = 'argos.graph.closenessScope.v1'
const COMMUNITY_MODE_KEY = 'argos.graph.communities.v1'
const ALERT_DANGER = '#9e3024'
const ALERT_ATTENTION = '#c2410c'
const MIN_ZOOM = 0.005
const MAX_ZOOM = 120
const MIN_NODE_SCALE = 0.15
const MAX_NODE_SCALE = 4
const GLOBAL_FILTERS_KEY = 'argos.graph.globalFilters.v1'
const NODE_FILTERS_KEY = 'argos.graph.nodeFilters.v1'

type SavedPosition = { x: number; y: number }

function readFreeMode(): boolean {
  try {
    return localStorage.getItem(FREE_MODE_KEY) === '1'
  } catch {
    return false
  }
}

function readNodeScale(): number {
  try {
    const value = Number(localStorage.getItem(NODE_SCALE_KEY))
    if (Number.isFinite(value) && value > 0) {
      return Math.min(MAX_NODE_SCALE, Math.max(MIN_NODE_SCALE, value))
    }
  } catch { /* default */ }
  return 1
}

function readClosenessMode(): boolean {
  try {
    return localStorage.getItem(CLOSENESS_MODE_KEY) === '1'
  } catch {
    return false
  }
}

function readClosenessScope(): string {
  try {
    return localStorage.getItem(CLOSENESS_SCOPE_KEY) ?? 'all'
  } catch {
    return 'all'
  }
}

function readCommunityMode(): boolean {
  try {
    return localStorage.getItem(COMMUNITY_MODE_KEY) === '1'
  } catch {
    return false
  }
}

function withAlpha(color: string, alpha: number): string {
  const value = color.replace('#', '')
  const red = Number.parseInt(value.slice(0, 2), 16)
  const green = Number.parseInt(value.slice(2, 4), 16)
  const blue = Number.parseInt(value.slice(4, 6), 16)
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`
}

function scoreTier(score: number): ClosenessTier {
  return score >= 80 ? 'intimo' : score >= 60 ? 'proximo' : score >= 40 ? 'conhecido' : score >= 20 ? 'distante' : 'passageiro'
}

const TIER_LABELS: Record<ClosenessTier, string> = {
  intimo: 'Círculo íntimo',
  proximo: 'Próximo',
  conhecido: 'Conhecido',
  distante: 'Distante',
  passageiro: 'Passageiro',
}

const CLOSENESS_COMPONENTS = [
  ['mutuality', 'Mutuidade'],
  ['reach', 'Alcance'],
  ['bridges', 'Pontes'],
  ['longevity', 'Longevidade'],
  ['recency', 'Presença'],
] as const

function relationshipLabel(relation: { mutual: boolean; follows: boolean; followedBy: boolean }): string {
  if (relation.mutual) return 'mútuo'
  if (relation.follows) return 'segue'
  if (relation.followedBy) return 'seguidor'
  return 'sem relação'
}

function eventLabel(event: DossierEvent): string {
  const account = `@${event.account}`
  switch (event.type) {
    case 'first-seen':
      return event.state === 'mutual'
        ? `Apareceu já como mútuo com ${account}`
        : event.state === 'follows'
          ? `Começou a seguir ${account}`
          : `${account} começou a seguir`
    case 'started-following':
      return `Começou a seguir ${account}`
    case 'stopped-following':
      return `Parou de seguir ${account}`
    case 'gained-follower':
      return `${account} começou a seguir`
    case 'lost-follower':
      return `${account} deixou de seguir`
    case 'became-mutual':
      return `Virou mútuo com ${account}`
    case 'mutual-ended':
      return `Relação mútua com ${account} terminou`
    default:
      return `Mudança de relação com ${account}`
  }
}

type InvestigationPair = { source: string; target: string; distance: number | null }
type InvestigationResult = {
  nodes: GraphNode[]
  edges: GraphEdge[]
  targets: string[]
  pairs: InvestigationPair[]
}

function buildInvestigation(data: GraphData, ids: string[], centerId: string | null): InvestigationResult | null {
  const available = new Set(data.nodes.map((node) => node.id))
  const targets = ids.filter((id, index) => available.has(id) && ids.indexOf(id) === index)
  if (targets.length < 2) return null
  const center = centerId && targets.includes(centerId) ? centerId : null
  const adjacency = new Map<string, GraphEdge[]>()
  for (const edge of data.edges) {
    if (!available.has(edge.source) || !available.has(edge.target)) continue
    const sourceEdges = adjacency.get(edge.source) ?? []
    sourceEdges.push(edge)
    adjacency.set(edge.source, sourceEdges)
    const targetEdges = adjacency.get(edge.target) ?? []
    targetEdges.push(edge)
    adjacency.set(edge.target, targetEdges)
  }
  const distances = new Map<string, Map<string, number>>()
  for (const target of targets) {
    const distance = new Map<string, number>([[target, 0]])
    const queue = [target]
    while (queue.length) {
      const current = queue.shift() as string
      const currentDistance = distance.get(current) ?? 0
      for (const edge of adjacency.get(current) ?? []) {
        const other = edge.source === current ? edge.target : edge.source
        if (distance.has(other)) continue
        distance.set(other, currentDistance + 1)
        queue.push(other)
      }
    }
    distances.set(target, distance)
  }
  const targetPairs: Array<{ source: string; target: string }> = []
  if (center) {
    for (const target of targets) {
      if (target !== center) targetPairs.push({ source: center, target })
    }
  } else {
    for (let first = 0; first < targets.length; first += 1) {
      for (let second = first + 1; second < targets.length; second += 1) {
        targetPairs.push({ source: targets[first], target: targets[second] })
      }
    }
  }
  const activeNodes = new Set(targets)
  const activeEdges = new Set<string>()
  const pairs: InvestigationPair[] = []
  for (const pair of targetPairs) {
    const source = pair.source
    const target = pair.target
    const fromSource = distances.get(source) as Map<string, number>
    const fromTarget = distances.get(target) as Map<string, number>
    const shortest = fromSource.get(target)
    pairs.push({ source, target, distance: shortest ?? null })
    if (shortest === undefined) continue
    for (const node of data.nodes) {
      const a = fromSource.get(node.id)
      const b = fromTarget.get(node.id)
      if (a === undefined || b === undefined) continue
      if (a + b === shortest) activeNodes.add(node.id)
    }
    for (const edge of data.edges) {
      const sourceDistance = fromSource.get(edge.source)
      const targetDistance = fromTarget.get(edge.target)
      const reverseSourceDistance = fromSource.get(edge.target)
      const reverseTargetDistance = fromTarget.get(edge.source)
      const forward = sourceDistance !== undefined && targetDistance !== undefined && sourceDistance + 1 + targetDistance === shortest
      const backward = reverseSourceDistance !== undefined && reverseTargetDistance !== undefined && reverseSourceDistance + 1 + reverseTargetDistance === shortest
      if (!forward && !backward) continue
      activeNodes.add(edge.source)
      activeNodes.add(edge.target)
      activeEdges.add(`${edge.source}\u0000${edge.target}`)
    }
  }
  return {
    nodes: data.nodes.filter((node) => activeNodes.has(node.id)),
    edges: data.edges.filter((edge) => activeEdges.has(`${edge.source}\u0000${edge.target}`)),
    targets,
    pairs,
  }
}

function readFreePositions(): Record<string, SavedPosition> {
  try {
    const parsed = JSON.parse(localStorage.getItem(FREE_POSITIONS_KEY) ?? '{}')
    if (!parsed || typeof parsed !== 'object') return {}
    const positions: Record<string, SavedPosition> = {}
    for (const [id, value] of Object.entries(parsed)) {
      if (!value || typeof value !== 'object') continue
      const position = value as Partial<SavedPosition>
      if (Number.isFinite(position.x) && Number.isFinite(position.y)) {
        positions[id] = { x: Number(position.x), y: Number(position.y) }
      }
    }
    return positions
  } catch {
    return {}
  }
}

function readGlobalFilters(): GlobalFilters {
  try {
    const raw = localStorage.getItem(GLOBAL_FILTERS_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<GlobalFilters>
      if (parsed && typeof parsed === 'object') {
        return {
          enabled: Boolean(parsed.enabled),
          following: typeof parsed.following === 'boolean' ? parsed.following : DEFAULT_GLOBAL_FILTERS.following,
          followers: typeof parsed.followers === 'boolean' ? parsed.followers : DEFAULT_GLOBAL_FILTERS.followers,
          mutual: typeof parsed.mutual === 'boolean' ? parsed.mutual : DEFAULT_GLOBAL_FILTERS.mutual,
          connectProfiles: typeof parsed.connectProfiles === 'boolean' ? parsed.connectProfiles : DEFAULT_GLOBAL_FILTERS.connectProfiles,
        }
      }
    }
  } catch { /* use defaults */ }
  if (readFreeMode()) {
    return { enabled: true, following: true, followers: true, mutual: true, connectProfiles: true }
  }
  return DEFAULT_GLOBAL_FILTERS
}

function readNodeFilters(): Record<string, NodeVisibility> {
  try {
    const parsed = JSON.parse(localStorage.getItem(NODE_FILTERS_KEY) ?? '{}')
    if (!parsed || typeof parsed !== 'object') return {}
    const filters: Record<string, NodeVisibility> = {}
    for (const [id, value] of Object.entries(parsed)) {
      if (!value || typeof value !== 'object') continue
      const candidate = value as Partial<NodeVisibility>
      filters[id] = {
        following: typeof candidate.following === 'boolean' ? candidate.following : true,
        followers: typeof candidate.followers === 'boolean' ? candidate.followers : true,
        mutual: typeof candidate.mutual === 'boolean' ? candidate.mutual : true,
      }
    }
    return filters
  } catch {
    return {}
  }
}

const dateFormatter = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' })
const timeFormatter = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' })

function formatDate(timestamp: number): string {
  return dateFormatter.format(new Date(timestamp))
}

function formatTime(timestamp: number): string {
  return timeFormatter.format(new Date(timestamp))
}

function plural(value: number, singular: string, pluralForm: string): string {
  return `${value} ${value === 1 ? singular : pluralForm}`
}

function nodeRadius(node: GraphNode): number {
  if (node.kind === 'tracked') return 15 + Math.min(4, node.degree / 14)
  if (node.kind === 'favorite') return 12
  return 5.2 + Math.min(4, node.degree * 0.7)
}

function hashAngle(id: string): { angle: number; distance: number } {
  let hash = 2166136261
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  const value = hash >>> 0
  return { angle: (value % 360) * (Math.PI / 180), distance: 42 + (value % 72) }
}

function createClusterForce(strength: number): Force<SimNode, SimLink> {
  let nodes: SimNode[] = []
  const force = (alpha: number) => {
    const byId = new Map(nodes.map((node) => [node.id, node]))
    for (const node of nodes) {
      if (node.kind !== 'connection') continue
      const anchor = byId.get(node.groupId)
      if (!anchor || anchor === node) continue
      node.vx = (node.vx ?? 0) + ((anchor.x ?? 0) - (node.x ?? 0)) * strength * alpha
      node.vy = (node.vy ?? 0) + ((anchor.y ?? 0) - (node.y ?? 0)) * strength * alpha
    }
  }
  force.initialize = (value: SimNode[]) => { nodes = value }
  return force
}

function drawStar(ctx: CanvasRenderingContext2D, cx: number, cy: number, outer: number, inner: number, color: string) {
  ctx.beginPath()
  for (let index = 0; index < 10; index += 1) {
    const radius = index % 2 === 0 ? outer : inner
    const angle = -Math.PI / 2 + (index * Math.PI) / 5
    const x = cx + Math.cos(angle) * radius
    const y = cy + Math.sin(angle) * radius
    if (index === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  const r = Math.min(radius, width / 2, height / 2)
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + width, y, x + width, y + height, r)
  ctx.arcTo(x + width, y + height, x, y + height, r)
  ctx.arcTo(x, y + height, x, y, r)
  ctx.arcTo(x, y, x + width, y, r)
  ctx.closePath()
}

function drawArrow(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, color: string, size: number) {
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(x - Math.cos(angle - 0.45) * size, y - Math.sin(angle - 0.45) * size)
  ctx.lineTo(x - Math.cos(angle + 0.45) * size, y - Math.sin(angle + 0.45) * size)
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
}

function endpoint(node: SimNode | string): SimNode | undefined {
  return typeof node === 'object' ? node : undefined
}

export function GraphPage({
  privacyMode,
  accounts,
  favorites,
  flagged,
  archived,
  snapshots,
  onScan,
  onScanProfile,
  onToggleFavorite,
  onToggleFlag,
  onOpenProfile,
}: {
  privacyMode: boolean
  accounts: ProfileAccount[]
  favorites: string[]
  flagged: string[]
  archived: string[]
  snapshots: unknown[]
  onScan: () => void
  onScanProfile: (handle: string) => void
  onToggleFavorite: (handle: string) => void
  onToggleFlag: (handle: string) => void
  onOpenProfile: (handle: string) => void
}) {
  const [data, setData] = useState<GraphData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [selectedId, setSelectedId] = useState('')
  const [query, setQuery] = useState('')
  const [size, setSize] = useState<Size>({ width: 0, height: 0 })
  const [globalFilters, setGlobalFilters] = useState<GlobalFilters>(readGlobalFilters)
  const [filterOpen, setFilterOpen] = useState(false)
  const [nodeFilters, setNodeFilters] = useState<Record<string, NodeVisibility>>(readNodeFilters)
  const [freeMode, setFreeMode] = useState(readFreeMode)
  const [nodeScale, setNodeScale] = useState(readNodeScale)
  const [investigationOpen, setInvestigationOpen] = useState(false)
  const [investigationEnabled, setInvestigationEnabled] = useState(false)
  const [investigationIds, setInvestigationIds] = useState<string[]>([])
  const [investigationQuery, setInvestigationQuery] = useState('')
  const [investigationAllPairs, setInvestigationAllPairs] = useState(false)
  const [investigationCenterId, setInvestigationCenterId] = useState('')
  const [closenessMode, setClosenessMode] = useState(readClosenessMode)
  const [closenessScope, setClosenessScope] = useState(readClosenessScope)
  const [communityMode, setCommunityMode] = useState(readCommunityMode)
  const [communityFocus, setCommunityFocus] = useState('')
  const [dossier, setDossier] = useState<Dossier | null>(null)
  const [dossierLoading, setDossierLoading] = useState(false)
  const [dossierError, setDossierError] = useState('')
  const [noteDraft, setNoteDraft] = useState('')
  const [tagsDraft, setTagsDraft] = useState('')
  const [notesSaving, setNotesSaving] = useState(false)
  const [notesSaved, setNotesSaved] = useState(false)
  const [initialFreePositions] = useState(readFreePositions)

  const wrapperRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const nodesRef = useRef<SimNode[]>([])
  const linksRef = useRef<SimLink[]>([])
  const simulationRef = useRef<Simulation<SimNode, SimLink> | null>(null)
  const settleTimerRef = useRef(0)
  const transformRef = useRef<Transform>({ x: 0, y: 0, k: 1 })
  const hoverRef = useRef<string | null>(null)
  const positionsRef = useRef(new Map<string, { x: number; y: number }>())
  const freePositionsRef = useRef<Record<string, SavedPosition>>(initialFreePositions)
  const nodeScaleRef = useRef(nodeScale)
  const renderScreenRef = useRef(new Map<string, { x: number; y: number; radius: number }>())
  const fittedRef = useRef(false)
  const drawRef = useRef<() => void>(() => {})
  const panelRef = useRef<HTMLElement>(null)
  const dragRef = useRef<{
    kind: 'node' | 'pan'
    node?: SimNode
    grabX: number
    grabY: number
    startX: number
    startY: number
    lastX: number
    lastY: number
    moved: boolean
    reacting: boolean
  } | null>(null)
  const drawFrameRef = useRef(0)

  const favoriteSet = useMemo(() => new Set(favorites), [favorites])
  const flaggedSet = useMemo(() => new Set(flagged), [flagged])
  const hasData = accounts.length > 0 || favorites.length > 0
  const investigationCenter = investigationAllPairs ? null : (investigationIds.includes(investigationCenterId) ? investigationCenterId : investigationIds[0] ?? null)
  const investigationResult = useMemo(
    () => (data ? buildInvestigation(data, investigationIds, investigationCenter) : null),
    [data, investigationCenter, investigationIds],
  )
  const investigationActive = investigationEnabled && Boolean(investigationResult)
  const investigationTargetSet = useMemo(() => new Set(investigationResult?.targets ?? []), [investigationResult])
  const visibleGraph = useMemo(() => {
    if (!data) return null
    if (investigationActive && investigationResult) {
      const nodes = investigationResult.nodes
      const edges = investigationResult.edges
      return {
        ...data,
        nodes,
        edges,
        stats: {
          tracked: nodes.filter((node) => node.tracked).length,
          favorites: nodes.filter((node) => node.favorite).length,
          connections: nodes.filter((node) => node.kind === 'connection').length,
          totalConnections: data.stats.totalConnections,
          edges: edges.length,
        },
        truncated: false,
      }
    }
    const anchorIds = new Set(data.nodes.filter((node) => node.kind !== 'connection').map((node) => node.id))
    const anchorNeighbors = new Map<string, Set<string>>()
    for (const edge of data.edges) {
      const sourceAnchor = anchorIds.has(edge.source)
      const targetAnchor = anchorIds.has(edge.target)
      if (sourceAnchor && !targetAnchor) {
        const neighbors = anchorNeighbors.get(edge.target) ?? new Set<string>()
        neighbors.add(edge.source)
        anchorNeighbors.set(edge.target, neighbors)
      } else if (!sourceAnchor && targetAnchor) {
        const neighbors = anchorNeighbors.get(edge.source) ?? new Set<string>()
        neighbors.add(edge.target)
        anchorNeighbors.set(edge.source, neighbors)
      }
    }
    const bridgeIds = new Set([...anchorNeighbors.entries()].filter(([, neighbors]) => neighbors.size >= 2).map(([id]) => id))
    const edges = data.edges.filter((edge) => {
      if (globalFilters.enabled) {
        const sourceAnchor = anchorIds.has(edge.source)
        const targetAnchor = anchorIds.has(edge.target)
        const sourceBridge = bridgeIds.has(edge.source)
        const targetBridge = bridgeIds.has(edge.target)
        const connectsProfiles = (sourceAnchor && (targetAnchor || targetBridge)) || (targetAnchor && sourceBridge)
        if (globalFilters.connectProfiles && !connectsProfiles) return false
        if (edge.mutual) return globalFilters.mutual
        const outgoing = sourceAnchor && globalFilters.following
        const incoming = targetAnchor && globalFilters.followers
        return Boolean(outgoing || incoming)
      }
      const sourceFilter = nodeFilters[edge.source] ?? ALL_VISIBLE
      const targetFilter = nodeFilters[edge.target] ?? ALL_VISIBLE
      if (edge.mutual) return sourceFilter.mutual && targetFilter.mutual
      return sourceFilter.following && targetFilter.followers
    })
    const connected = new Set(edges.flatMap((edge) => [edge.source, edge.target]))
    const nodes = data.nodes.filter((node) => node.kind !== 'connection' || connected.has(node.id))
    return {
      ...data,
      nodes,
      edges,
      stats: {
        tracked: nodes.filter((node) => node.tracked).length,
        favorites: nodes.filter((node) => node.favorite).length,
        connections: nodes.filter((node) => node.kind === 'connection').length,
        totalConnections: data.stats.totalConnections,
        edges: edges.length,
      },
    }
  }, [data, globalFilters, investigationActive, investigationResult, nodeFilters])
  const selectedNode = visibleGraph?.nodes.find((node) => node.id === selectedId)
  const selectedFilter = selectedNode ? nodeFilters[selectedNode.id] ?? ALL_VISIBLE : ALL_VISIBLE
  const investigationAnchors = useMemo(() => data?.nodes.filter((node) => node.kind !== 'connection') ?? [], [data])
  const investigationSearchResults = useMemo(() => {
    if (!data) return []
    const query = investigationQuery.trim().toLowerCase().replace(/^@/, '')
    if (!query) return []
    return data.nodes
      .filter((node) => node.id.includes(query) && !investigationIds.includes(node.id))
      .slice(0, 8)
  }, [data, investigationIds, investigationQuery])
  const closenessAnchors = useMemo(() => visibleGraph?.nodes.filter((node) => node.kind !== 'connection') ?? [], [visibleGraph])
  const activeClosenessScope = closenessScope === 'all' || closenessAnchors.some((node) => node.id === closenessScope) ? closenessScope : 'all'
  const closenessRanking = useMemo(() => {
    if (!visibleGraph) return []
    const rows = visibleGraph.nodes
      .filter((node) => node.kind === 'connection' && node.closeness)
      .map((node) => {
        const closeness = node.closeness
        if (!closeness) return null
        const relation = activeClosenessScope === 'all' ? null : closeness.anchors.find((anchor) => anchor.id === activeClosenessScope)
        const score = activeClosenessScope === 'all' ? closeness.score : relation?.score ?? 0
        const mutual = activeClosenessScope === 'all' ? closeness.mutualAnchors > 0 : Boolean(relation?.mutual)
        return { node, score, overall: closeness.score, mutual, tier: scoreTier(score) }
      })
      .filter((row): row is { node: GraphNode; score: number; overall: number; mutual: boolean; tier: ClosenessTier } => Boolean(row && row.score > 0))
      .sort((a, b) => b.score - a.score || b.overall - a.overall || a.node.id.localeCompare(b.node.id))
      .slice(0, 12)
    return rows
  }, [activeClosenessScope, visibleGraph])

  const anchorProximity = useMemo(() => {
    const values = new Map<string, number>()
    if (!visibleGraph) return values
    const sums = new Map<string, { sum: number; count: number; mutual: number }>()
    for (const node of visibleGraph.nodes) {
      if (node.kind !== 'connection' || !node.closeness) continue
      for (const relation of node.closeness.anchors) {
        const entry = sums.get(relation.id) ?? { sum: 0, count: 0, mutual: 0 }
        entry.sum += relation.score
        entry.count += 1
        if (relation.mutual) entry.mutual += 1
        sums.set(relation.id, entry)
      }
    }
    let maxConnections = 1
    let maxMutual = 1
    for (const entry of sums.values()) {
      maxConnections = Math.max(maxConnections, entry.count)
      maxMutual = Math.max(maxMutual, entry.mutual)
    }
    for (const node of visibleGraph.nodes) {
      if (node.kind === 'connection') continue
      const entry = sums.get(node.id)
      if (!entry) {
        values.set(node.id, 0)
        continue
      }
      const average = entry.sum / entry.count
      const score = Math.round(0.45 * average + 0.35 * (entry.mutual / maxMutual) * 100 + 0.2 * (entry.count / maxConnections) * 100)
      values.set(node.id, Math.min(100, score))
    }
    if (activeClosenessScope !== 'all' && sums.has(activeClosenessScope)) values.set(activeClosenessScope, 100)
    return values
  }, [activeClosenessScope, visibleGraph])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError('')
    loadGraph()
      .then((value) => {
        if (cancelled) return
        setData(value)
        setLoading(false)
      })
      .catch((reason) => {
        if (cancelled) return
        setError(reason instanceof Error ? reason.message : 'Não consegui carregar o grafo.')
        setLoading(false)
      })
    return () => { cancelled = true }
  }, [accounts, archived, favorites, reloadKey, snapshots])

  useEffect(() => {
    if (!wrapperRef.current) return
    const wrapper = wrapperRef.current
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (!entry) return
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height })
    })
    observer.observe(wrapper)
    setSize({ width: wrapper.clientWidth, height: wrapper.clientHeight })
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (visibleGraph && selectedId && !visibleGraph.nodes.some((node) => node.id === selectedId)) setSelectedId('')
  }, [selectedId, visibleGraph])

  useEffect(() => {
    if (!visibleGraph || !size.width || !size.height) return
    const width = size.width
    const height = size.height
    const centerX = width / 2
    const centerY = height / 2
    const nodeById = new Map<string, SimNode>()
    const anchors = visibleGraph.nodes.filter((node) => node.kind !== 'connection')
    const anchorRadius = anchors.length <= 1
      ? 0
      : anchors.length === 2
        ? Math.min(width * 0.24, height * 0.34)
        : Math.max(96, Math.min(width, height) * 0.23)

    const nodes: SimNode[] = visibleGraph.nodes.map((node, index) => {
      const previous = positionsRef.current.get(node.id)
      const stored = freePositionsRef.current[node.id]
      const start = freeMode ? stored ?? previous : previous
      if (start) return { ...node, x: start.x, y: start.y }
      if (node.kind !== 'connection') {
        const anchorIndex = anchors.findIndex((anchor) => anchor.id === node.id)
        const angle = anchors.length <= 1
          ? 0
          : anchors.length === 2
            ? (anchorIndex === 0 ? Math.PI : 0)
            : -Math.PI / 2 + (anchorIndex / Math.max(1, anchors.length)) * Math.PI * 2
        return {
          ...node,
          x: centerX + Math.cos(angle) * anchorRadius,
          y: centerY + Math.sin(angle) * anchorRadius,
        }
      }
      const seed = hashAngle(node.id)
      return {
        ...node,
        x: centerX + Math.cos(seed.angle) * seed.distance + (index % 5),
        y: centerY + Math.sin(seed.angle) * seed.distance + (index % 3),
      }
    })

    for (const node of nodes) nodeById.set(node.id, node)
    for (const node of nodes) {
      if (node.kind !== 'connection' || !nodeById.has(node.groupId)) continue
      if (positionsRef.current.has(node.id) || freePositionsRef.current[node.id]) continue
      const anchor = nodeById.get(node.groupId)
      if (!anchor) continue
      const seed = hashAngle(node.id)
      node.x = (anchor.x ?? centerX) + Math.cos(seed.angle) * seed.distance
      node.y = (anchor.y ?? centerY) + Math.sin(seed.angle) * seed.distance
    }

    const links: SimLink[] = visibleGraph.edges.flatMap((edge) => {
      const source = nodeById.get(edge.source)
      const target = nodeById.get(edge.target)
      if (!source || !target) return []
      return [{ source, target, mutual: edge.mutual }]
    })

    nodesRef.current = nodes
    linksRef.current = links
    fittedRef.current = false

    if (freeMode) {
      window.clearTimeout(settleTimerRef.current)
      simulationRef.current?.stop()
      simulationRef.current = null
      for (const node of nodes) {
        node.fx = null
        node.fy = null
        if (Number.isFinite(node.x) && Number.isFinite(node.y)) positionsRef.current.set(node.id, { x: node.x ?? 0, y: node.y ?? 0 })
      }
      saveFreePositions(nodes)
      drawRef.current()
      const freeFitTimer = window.setTimeout(() => fitToView(true), 120)
      return () => {
        window.clearTimeout(freeFitTimer)
        window.clearTimeout(settleTimerRef.current)
        simulationRef.current?.stop()
        simulationRef.current = null
        for (const node of nodes) {
          node.fx = null
          node.fy = null
        }
        saveFreePositions()
      }
    }

    if (investigationActive) {
      const targets = nodes.filter((node) => investigationTargetSet.has(node.id))
      const radius = Math.min(width, height) * 0.32
      const centerNode = investigationCenter ? targets.find((node) => node.id === investigationCenter) : undefined
      if (centerNode && targets.length >= 3) {
        centerNode.x = centerX
        centerNode.y = centerY
        centerNode.vx = 0
        centerNode.vy = 0
        centerNode.fx = centerX
        centerNode.fy = centerY
        const others = targets.filter((node) => node.id !== centerNode.id)
        others.forEach((node, index) => {
          const angle = (index / Math.max(1, others.length)) * Math.PI * 2
          node.x = centerX + Math.cos(angle) * radius
          node.y = centerY + Math.sin(angle) * radius
          node.vx = 0
          node.vy = 0
          node.fx = node.x
          node.fy = node.y
        })
      } else {
        targets.forEach((node, index) => {
          const angle = (index / Math.max(1, targets.length)) * Math.PI * 2
          node.x = centerX + Math.cos(angle) * radius
          node.y = centerY + Math.sin(angle) * radius
          node.vx = 0
          node.vy = 0
          node.fx = node.x
          node.fy = node.y
        })
      }
    }

    const simulation = forceSimulation<SimNode, SimLink>(nodes)
      .force('link', forceLink<SimNode, SimLink>(links)
        .id((node) => node.id)
        .distance((link) => {
          const source = endpoint(link.source)
          const target = endpoint(link.target)
          if (!source || !target) return 70
          if (source.kind !== 'connection' && target.kind !== 'connection') return 170
          if (source.kind === 'connection' && target.kind === 'connection') return 36
          const seed = hashAngle(`${source.id}:${target.id}`)
          const spread = 42 + (seed.distance - 42) * 0.85
          return link.mutual ? spread + 14 : spread
        })
        .strength((link) => (link.mutual ? 0.34 : 0.2)))
      .force('charge', forceManyBody<SimNode>().strength((node) => {
        if (node.kind === 'tracked') return -700
        if (node.kind === 'favorite') return -460
        return -82
      }))
      .force('center', forceCenter(centerX, centerY))
      .force('x', forceX(centerX).strength(0.012))
      .force('y', forceY(centerY).strength(0.012))
      .force('collide', forceCollide<SimNode>((node) => nodeRadius(node) * nodeScaleRef.current + 8).iterations(2))
      .force('cluster', createClusterForce(0.045))
      .alpha(0.9)
      .alphaDecay(0.025)
      .velocityDecay(0.38)
      .on('tick', () => {
        for (const node of nodes) positionsRef.current.set(node.id, { x: node.x ?? 0, y: node.y ?? 0 })
        drawRef.current()
      })
      .on('end', () => {
        if (fittedRef.current) return
        fittedRef.current = true
        fitToView(true)
      })
    simulationRef.current = simulation
    drawRef.current()
    const fitTimer = window.setTimeout(() => fitToView(true), 950)
    return () => {
      window.clearTimeout(fitTimer)
      simulation.stop()
      if (simulationRef.current === simulation) simulationRef.current = null
    }
  }, [freeMode, investigationActive, investigationCenter, investigationTargetSet, size, visibleGraph])

  function fitToView(redraw = false) {
    const nodes = nodesRef.current
    const canvas = canvasRef.current
    if (!nodes.length || !canvas) return
    const width = size.width
    const height = size.height
    if (!width || !height) return
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const node of nodes) {
      minX = Math.min(minX, node.x ?? 0)
      minY = Math.min(minY, node.y ?? 0)
      maxX = Math.max(maxX, node.x ?? 0)
      maxY = Math.max(maxY, node.y ?? 0)
    }
    const contentWidth = Math.max(1, maxX - minX)
    const contentHeight = Math.max(1, maxY - minY)
    const padX = Math.min(96, Math.max(54, width * 0.08))
    const padY = 76
    const k = Math.min(2.5, Math.max(MIN_ZOOM, Math.min((width - padX * 2) / contentWidth, (height - padY * 2) / contentHeight)))
    const next = {
      k,
      x: width / 2 - ((minX + maxX) / 2) * k,
      y: height / 2 - ((minY + maxY) / 2) * k,
    }
    transformRef.current = next
    if (redraw) drawRef.current()
  }

  function centerOn(node: SimNode, k = 1) {
    const width = size.width
    const height = size.height
    if (!width || !height) return
    transformRef.current = {
      k,
      x: width / 2 - (node.x ?? 0) * k,
      y: height / 2 - (node.y ?? 0) * k,
    }
    setSelectedId(node.id)
    drawRef.current()
  }

  function zoomAt(screenX: number, screenY: number, factor: number) {
    const current = transformRef.current
    const nextK = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, current.k * factor))
    const worldX = (screenX - current.x) / current.k
    const worldY = (screenY - current.y) / current.k
    transformRef.current = {
      k: nextK,
      x: screenX - worldX * nextK,
      y: screenY - worldY * nextK,
    }
    requestDraw()
  }

  function reorganize() {
    const nodes = nodesRef.current
    if (!nodes.length || !size.width || !size.height) return
    for (const node of nodes) {
      node.x = size.width / 2 + (Math.random() - 0.5) * size.width * 0.72
      node.y = size.height / 2 + (Math.random() - 0.5) * size.height * 0.72
      node.vx = 0
      node.vy = 0
      node.fx = null
      node.fy = null
    }
    fittedRef.current = false
    setSelectedId('')
    simulationRef.current?.alpha(0.95).restart()
    drawRef.current()
  }

  function startFreeReaction(dragged: SimNode) {
    const nodes = nodesRef.current
    const links = linksRef.current
    if (!nodes.length || !links.length) return
    window.clearTimeout(settleTimerRef.current)
    const active = new Set<string>([dragged.id])
    for (const link of links) {
      const source = endpoint(link.source)
      const target = endpoint(link.target)
      if (!source || !target) continue
      if (source.id === dragged.id) active.add(target.id)
      if (target.id === dragged.id) active.add(source.id)
    }
    for (const node of nodes) {
      node.vx = 0
      node.vy = 0
      if (node.kind === 'connection' && active.has(node.id)) {
        node.fx = null
        node.fy = null
      } else {
        node.fx = node.x ?? 0
        node.fy = node.y ?? 0
      }
    }
    for (const link of links) {
      const source = endpoint(link.source)
      const target = endpoint(link.target)
      if (!source || !target) continue
      link.restDistance = Math.max(18, Math.hypot((source.x ?? 0) - (target.x ?? 0), (source.y ?? 0) - (target.y ?? 0)))
    }
    let simulation = simulationRef.current
    if (!simulation) {
      simulation = forceSimulation<SimNode, SimLink>(nodes)
        .force('link', forceLink<SimNode, SimLink>(links)
          .id((node) => node.id)
          .distance((link) => link.restDistance ?? 70)
          .strength((link) => (link.mutual ? 0.34 : 0.26)))
        .force('charge', forceManyBody<SimNode>()
          .strength((node) => (node.kind === 'connection' ? -10 : 0))
          .distanceMax(180))
        .force('collide', forceCollide<SimNode>((node) => nodeRadius(node) * nodeScaleRef.current + 5).iterations(1))
        .force('cluster', createClusterForce(0.02))
        .alphaDecay(0.055)
        .velocityDecay(0.5)
        .on('tick', () => {
          for (const node of nodes) positionsRef.current.set(node.id, { x: node.x ?? 0, y: node.y ?? 0 })
          drawRef.current()
        })
      simulationRef.current = simulation
    }
    simulation.alpha(0.35).alphaTarget(0.22).restart()
  }

  function settleFreeReaction() {
    const simulation = simulationRef.current
    if (!simulation) {
      saveFreePositions()
      return
    }
    simulation.alphaTarget(0)
    window.clearTimeout(settleTimerRef.current)
    settleTimerRef.current = window.setTimeout(() => {
      if (simulationRef.current === simulation) simulationRef.current = null
      simulation.stop()
      for (const node of nodesRef.current) {
        node.fx = null
        node.fy = null
        node.vx = 0
        node.vy = 0
      }
      saveFreePositions()
      drawRef.current()
    }, 480)
  }

  function toggleNodeFilter(kind: keyof NodeVisibility) {
    if (!selectedNode || globalFilters.enabled) return
    setNodeFilters((current) => {
      const filter = current[selectedNode.id] ?? ALL_VISIBLE
      return { ...current, [selectedNode.id]: { ...filter, [kind]: !filter[kind] } }
    })
  }

  function updateGlobalOption(patch: Partial<GlobalFilters>) {
    setGlobalFilters((current) => ({ ...current, ...patch, enabled: true }))
  }

  function toggleInvestigationTarget(id: string) {
    setInvestigationIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])
  }

  function requestDraw() {
    if (drawFrameRef.current) return
    drawFrameRef.current = requestAnimationFrame(() => {
      drawFrameRef.current = 0
      drawRef.current()
    })
  }

  function screenPoint(event: ReactPointerEvent<HTMLCanvasElement>): { x: number; y: number } {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  function hitTest(screenX: number, screenY: number): SimNode | null {
    const transform = transformRef.current
    const candidates = [...nodesRef.current].reverse()
    for (const node of candidates) {
      const rendered = renderScreenRef.current.get(node.id)
      const zoomScale = node.kind === 'connection' ? Math.min(1, transform.k) : Math.max(0.85, Math.min(1, transform.k))
      const x = rendered ? rendered.x : (node.x ?? 0) * transform.k + transform.x
      const y = rendered ? rendered.y : (node.y ?? 0) * transform.k + transform.y
      const radius = rendered ? rendered.radius : nodeRadius(node) * nodeScaleRef.current * zoomScale
      if (Math.hypot(screenX - x, screenY - y) <= radius + 7) return node
    }
    return null
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLCanvasElement>) {
    const point = screenPoint(event)
    const node = hitTest(point.x, point.y)
    event.currentTarget.setPointerCapture(event.pointerId)
    let grabX = 0
    let grabY = 0
    if (node) {
      const transform = transformRef.current
      const rendered = renderScreenRef.current.get(node.id)
      const nodeX = rendered ? rendered.x : (node.x ?? 0) * transform.k + transform.x
      const nodeY = rendered ? rendered.y : (node.y ?? 0) * transform.k + transform.y
      grabX = nodeX - point.x
      grabY = nodeY - point.y
      if (!freeMode) {
        node.fx = node.x
        node.fy = node.y
        simulationRef.current?.alphaTarget(0.18).restart()
      }
      event.currentTarget.style.cursor = 'grabbing'
    }
    dragRef.current = {
      kind: node ? 'node' : 'pan',
      node: node ?? undefined,
      grabX,
      grabY,
      startX: point.x,
      startY: point.y,
      lastX: point.x,
      lastY: point.y,
      moved: false,
      reacting: false,
    }
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLCanvasElement>) {
    const point = screenPoint(event)
    const drag = dragRef.current
    if (drag) {
      const distance = Math.hypot(point.x - drag.startX, point.y - drag.startY)
      if (distance > 3) drag.moved = true
      if (drag.kind === 'node' && drag.node) {
        const transform = transformRef.current
        const worldX = (point.x + drag.grabX - transform.x) / transform.k
        const worldY = (point.y + drag.grabY - transform.y) / transform.k
        if (freeMode) {
          if (!drag.reacting) {
            startFreeReaction(drag.node)
            drag.reacting = true
          }
          drag.node.fx = worldX
          drag.node.fy = worldY
          drag.node.x = worldX
          drag.node.y = worldY
          drag.node.vx = 0
          drag.node.vy = 0
          positionsRef.current.set(drag.node.id, { x: worldX, y: worldY })
          simulationRef.current?.alphaTarget(0.22).restart()
        } else {
          drag.node.fx = worldX
          drag.node.fy = worldY
          simulationRef.current?.alphaTarget(0.18).restart()
        }
      } else if (drag.kind === 'pan') {
        transformRef.current = {
          ...transformRef.current,
          x: transformRef.current.x + point.x - drag.lastX,
          y: transformRef.current.y + point.y - drag.lastY,
        }
      }
      drag.lastX = point.x
      drag.lastY = point.y
      requestDraw()
      return
    }
    const node = hitTest(point.x, point.y)
    const next = node?.id ?? null
    event.currentTarget.style.cursor = node ? 'pointer' : 'grab'
    if (next !== hoverRef.current) {
      hoverRef.current = next
      requestDraw()
    }
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current
    dragRef.current = null
    if (drag?.kind === 'node' && drag.node) {
      if (freeMode && drag.reacting) {
        saveFreePositions()
        settleFreeReaction()
      } else if (!freeMode) {
        drag.node.fx = null
        drag.node.fy = null
        simulationRef.current?.alphaTarget(0).restart()
      }
      if (!drag.moved) setSelectedId(drag.node.id)
    } else if (drag && !drag.moved) {
      setSelectedId('')
    }
    event.currentTarget.style.cursor = 'grab'
    try { event.currentTarget.releasePointerCapture(event.pointerId) } catch { /* already released */ }
    requestDraw()
  }

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const handler = (event: WheelEvent) => {
      event.preventDefault()
      const rect = canvas.getBoundingClientRect()
      const screenX = event.clientX - rect.left
      const screenY = event.clientY - rect.top
      zoomAt(screenX, screenY, Math.exp(-event.deltaY * 0.0014))
    }
    canvas.addEventListener('wheel', handler, { passive: false })
    return () => canvas.removeEventListener('wheel', handler)
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const context = canvas.getContext('2d')
    if (!context) return
    const width = size.width
    const height = size.height
    if (!width || !height) return

    const dpr = window.devicePixelRatio || 1
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
    }
    const draw = () => {
      context.setTransform(dpr, 0, 0, dpr, 0, 0)
      context.clearRect(0, 0, width, height)
      context.fillStyle = SURFACE
      context.fillRect(0, 0, width, height)

      const transform = transformRef.current
      const connectionZoom = Math.min(1, transform.k)
      const anchorZoom = Math.max(0.85, connectionZoom)
      const zoomNodeScale = connectionZoom
      const nodes = nodesRef.current
      const links = linksRef.current
      const byId = new Map(nodes.map((node) => [node.id, node]))
      const focus = selectedId || hoverRef.current
      const neighbors = new Set<string>()
      if (focus) {
        neighbors.add(focus)
        for (const link of links) {
          const source = endpoint(link.source)
          const target = endpoint(link.target)
          if (!source || !target) continue
          if (source.id === focus) neighbors.add(target.id)
          if (target.id === focus) neighbors.add(source.id)
        }
      }
      const normalizedQuery = query.trim().toLowerCase().replace(/^@/, '')

      const toneById = new Map<string, 'following' | 'follower' | 'mutual'>()
      const toneRank = { follower: 0, following: 1, mutual: 2 } as const
      const setTone = (id: string, tone: 'following' | 'follower' | 'mutual') => {
        const node = byId.get(id)
        if (!node || node.kind !== 'connection') return
        const current = toneById.get(id)
        if (!current || toneRank[tone] > toneRank[current]) toneById.set(id, tone)
      }
      for (const link of links) {
        const source = endpoint(link.source)
        const target = endpoint(link.target)
        if (!source || !target) continue
        if (link.mutual) {
          setTone(source.id, 'mutual')
          setTone(target.id, 'mutual')
        } else {
          if (source.kind === 'connection' && target.kind !== 'connection') setTone(source.id, 'follower')
          if (target.kind === 'connection' && source.kind !== 'connection') setTone(target.id, 'following')
        }
      }

      const grid = 24
      const offsetX = ((transform.x % grid) + grid) % grid
      const offsetY = ((transform.y % grid) + grid) % grid
      context.fillStyle = GRID
      for (let x = offsetX; x < width; x += grid) {
        for (let y = offsetY; y < height; y += grid) context.fillRect(x, y, 1, 1)
      }

      const closenessScoreFor = (node: SimNode) => {
        if (!closenessMode || node.kind !== 'connection' || !node.closeness) return 0
        if (activeClosenessScope === 'all') return node.closeness.score
        return node.closeness.anchors.find((anchor) => anchor.id === activeClosenessScope)?.score ?? 0
      }

      const screenById = new Map<string, { x: number; y: number; radius: number }>()
      for (const node of nodes) {
        const zoomScale = node.kind === 'connection' ? connectionZoom : anchorZoom
        const closenessBoost = node.kind === 'connection' ? 1 + (closenessScoreFor(node) / 100) * 0.5 : 1
        screenById.set(node.id, {
          x: (node.x ?? 0) * transform.k + transform.x,
          y: (node.y ?? 0) * transform.k + transform.y,
          radius: nodeRadius(node) * nodeScale * zoomScale * closenessBoost,
        })
      }

      const anchorsOnScreen = nodes.filter((node) => node.kind !== 'connection')
      const anchorRadii = new Map<string, number>()
      for (const node of anchorsOnScreen) {
        const current = screenById.get(node.id)
        if (!current) continue
        let radius = current.radius
        for (const other of anchorsOnScreen) {
          if (other.id === node.id) continue
          const otherScreen = screenById.get(other.id)
          if (!otherScreen) continue
          const dx = current.x - otherScreen.x
          const dy = current.y - otherScreen.y
          const distanceSq = dx * dx + dy * dy
          if (distanceSq > 22500) continue
          radius = Math.min(radius, Math.sqrt(distanceSq) - otherScreen.radius - 1.2)
        }
        anchorRadii.set(node.id, Math.max(5.5, radius))
      }
      for (const [id, radius] of anchorRadii) {
        const screen = screenById.get(id)
        if (screen) screen.radius = radius
      }

      const connectionNodes = nodes.filter((node) => node.kind === 'connection')
      const draggedId = dragRef.current?.node?.id
      const groupableConnections = draggedId ? connectionNodes.filter((node) => node.id !== draggedId) : connectionNodes
      const minConnectionRadius = Math.max(0.5, 1.15 * nodeScale)
      if (groupableConnections.length > 1) {
        const groupDistance = 10
        const cells = new Map<string, number[]>()
        for (let index = 0; index < groupableConnections.length; index += 1) {
          const screen = screenById.get(groupableConnections[index].id)
          if (!screen) continue
          const key = `${Math.floor(screen.x / groupDistance)},${Math.floor(screen.y / groupDistance)}`
          const bucket = cells.get(key)
          if (bucket) bucket.push(index)
          else cells.set(key, [index])
        }
        const visited = new Set<string>()
        for (let seed = 0; seed < groupableConnections.length; seed += 1) {
          const seedNode = groupableConnections[seed]
          if (visited.has(seedNode.id)) continue
          const queue: SimNode[] = [seedNode]
          const group: SimNode[] = []
          visited.add(seedNode.id)
          while (queue.length) {
            const current = queue.pop() as SimNode
            const currentScreen = screenById.get(current.id)
            if (!currentScreen) continue
            group.push(current)
            const cellX = Math.floor(currentScreen.x / groupDistance)
            const cellY = Math.floor(currentScreen.y / groupDistance)
            for (let offsetX = -1; offsetX <= 1; offsetX += 1) {
              for (let offsetY = -1; offsetY <= 1; offsetY += 1) {
                const bucket = cells.get(`${cellX + offsetX},${cellY + offsetY}`)
                if (!bucket) continue
                for (const otherIndex of bucket) {
                  const other = groupableConnections[otherIndex]
                  if (visited.has(other.id)) continue
                  const otherScreen = screenById.get(other.id)
                  if (!otherScreen) continue
                  if (Math.hypot(currentScreen.x - otherScreen.x, currentScreen.y - otherScreen.y) > groupDistance) continue
                  visited.add(other.id)
                  queue.push(other)
                }
              }
            }
          }
          if (group.length < 2) continue
          let centerX = 0
          let centerY = 0
          let maxRadius = 1.6
          for (const node of group) {
            const screen = screenById.get(node.id)
            if (!screen) continue
            centerX += screen.x
            centerY += screen.y
            maxRadius = Math.max(maxRadius, Math.max(1.6, screen.radius), minConnectionRadius)
          }
          centerX /= group.length
          centerY /= group.length
          group.sort((a, b) => {
            const aTone = toneById.get(a.id)
            const bTone = toneById.get(b.id)
            const aRank = aTone ? toneRank[aTone] : 3
            const bRank = bTone ? toneRank[bTone] : 3
            if (aRank !== bRank) return aRank - bRank
            const aScreen = screenById.get(a.id)
            const bScreen = screenById.get(b.id)
            if (!aScreen || !bScreen) return a.id.localeCompare(b.id)
            const aAngle = Math.atan2(aScreen.y - centerY, aScreen.x - centerX)
            const bAngle = Math.atan2(bScreen.y - centerY, bScreen.x - centerX)
            return aAngle - bAngle || a.id.localeCompare(b.id)
          })
          const spacing = Math.max(7, maxRadius * 2 + 2)
          const columns = Math.ceil(Math.sqrt(group.length))
          const rows = Math.ceil(group.length / columns)
          for (let index = 0; index < group.length; index += 1) {
            const screen = screenById.get(group[index].id)
            if (!screen) continue
            const column = index % columns
            const row = Math.floor(index / columns)
            screen.x = centerX + (column - (columns - 1) / 2) * spacing
            screen.y = centerY + (row - (rows - 1) / 2) * spacing
          }
        }
      }

      for (const node of connectionNodes) {
        const current = screenById.get(node.id)
        if (!current) continue
        const minDotRadius = minConnectionRadius
        let radius = current.radius
        for (const other of nodes) {
          if (other.id === node.id) continue
          const otherScreen = screenById.get(other.id)
          if (!otherScreen) continue
          const dx = current.x - otherScreen.x
          const dy = current.y - otherScreen.y
          const distanceSq = dx * dx + dy * dy
          if (distanceSq > 22500) continue
          radius = Math.min(radius, Math.sqrt(distanceSq) - otherScreen.radius - 1.2)
          if (radius <= minDotRadius) break
        }
        current.radius = Math.max(minDotRadius, radius)
      }
      renderScreenRef.current = screenById

      if (communityMode && communityFocus && data?.communities?.length) {
        const community = data.communities.find((item) => item.id === communityFocus)
        if (community) {
          const points = nodes
            .filter((node) => node.communityId === community.id)
            .map((node) => screenById.get(node.id))
            .filter((point): point is { x: number; y: number; radius: number } => Boolean(point))
          if (points.length > 1) {
            const centerX = points.reduce((total, point) => total + point.x, 0) / points.length
            const centerY = points.reduce((total, point) => total + point.y, 0) / points.length
            const radius = Math.max(...points.map((point) => Math.hypot(point.x - centerX, point.y - centerY) + point.radius)) + 26
            context.beginPath()
            context.arc(centerX, centerY, radius, 0, Math.PI * 2)
            context.fillStyle = withAlpha(community.color, 0.08)
            context.fill()
            context.strokeStyle = withAlpha(community.color, 0.34)
            context.lineWidth = 1.6
            context.stroke()
          }
        }
      }

      const groups = new Map<string, SimNode[]>()
      for (const node of nodes) {
        const key = node.kind === 'connection' ? node.groupId : node.id
        const members = groups.get(key) ?? []
        members.push(node)
        groups.set(key, members)
      }
      for (const [anchorId, members] of groups) {
        if (members.length < 2) continue
        const anchor = byId.get(anchorId)
        if (!anchor) continue
        const anchorScreen = screenById.get(anchor.id)
        if (!anchorScreen) continue
        const anchorX = anchorScreen.x
        const anchorY = anchorScreen.y
        let radius = 54
        for (const member of members) {
          const memberScreen = screenById.get(member.id)
          if (!memberScreen) continue
          radius = Math.max(radius, Math.hypot(memberScreen.x - anchorX, memberScreen.y - anchorY) + 24 + memberScreen.radius)
        }
        radius = Math.min(260 + Math.max(0, nodeScale - 1) * 80, radius)
        context.beginPath()
        context.arc(anchorX, anchorY, radius, 0, Math.PI * 2)
        context.fillStyle = anchor.favorite ? 'rgba(181, 138, 76, .055)' : 'rgba(23, 24, 27, .028)'
        context.fill()
        context.strokeStyle = anchor.favorite ? 'rgba(181, 138, 76, .16)' : 'rgba(23, 24, 27, .09)'
        context.lineWidth = 1
        context.setLineDash([4, 6])
        context.stroke()
        context.setLineDash([])
      }

      for (const link of links) {
        const source = endpoint(link.source)
        const target = endpoint(link.target)
        if (!source || !target) continue
        const touchesFocus = !focus || source.id === focus || target.id === focus
        const isMutual = link.mutual
        let color = MUTED
        if (isMutual) color = MUTUAL
        else if (focus) {
          if (source.id === focus) color = FOLLOWING
          else if (target.id === focus) color = FOLLOWER
        } else {
          const sourceMonitor = source.kind !== 'connection'
          const targetMonitor = target.kind !== 'connection'
          if (sourceMonitor && !targetMonitor) color = FOLLOWING
          else if (!sourceMonitor && targetMonitor) color = FOLLOWER
          else if (sourceMonitor && targetMonitor) color = FOLLOWING
        }
        const sourceScreen = screenById.get(source.id)
        const targetScreen = screenById.get(target.id)
        if (!sourceScreen || !targetScreen) continue
        if (communityMode && source.communityId && source.communityId === target.communityId && source.communityColor) {
          color = source.communityColor
        }
        const outsideCommunity = Boolean(communityMode && communityFocus && source.communityId !== communityFocus && target.communityId !== communityFocus)
        const sourceX = sourceScreen.x
        const sourceY = sourceScreen.y
        const targetX = targetScreen.x
        const targetY = targetScreen.y
        const dx = targetX - sourceX
        const dy = targetY - sourceY
        const length = Math.hypot(dx, dy)
        if (length < 2) continue
        const sourceRadius = sourceScreen.radius * (focus === source.id ? 1.12 : 1)
        const targetRadius = targetScreen.radius * (focus === target.id ? 1.12 : 1)
        const ux = dx / length
        const uy = dy / length
        const startX = sourceX + ux * (sourceRadius + 6)
        const startY = sourceY + uy * (sourceRadius + 6)
        const endX = targetX - ux * (targetRadius + 8)
        const endY = targetY - uy * (targetRadius + 8)
        const curve = freeMode ? 0 : isMutual ? 0 : Math.min(30, length * 0.08)
        const controlX = (startX + endX) / 2 - uy * curve
        const controlY = (startY + endY) / 2 + ux * curve
        const connectionToConnection = source.kind === 'connection' && target.kind === 'connection'
        const lineAlpha = outsideCommunity ? .03 : focus ? (touchesFocus ? .9 : .06) : connectionToConnection ? (investigationActive ? .3 : .2) : (investigationActive ? .72 : .4)
        const baseLineWidth = focus && touchesFocus ? 2 : isMutual ? 1.7 : connectionToConnection ? 1 : 1.2
        const lineWidth = investigationActive ? baseLineWidth + 0.35 : baseLineWidth
        context.beginPath()
        context.moveTo(startX, startY)
        context.quadraticCurveTo(controlX, controlY, endX, endY)
        context.globalAlpha = focus ? (touchesFocus ? .55 : .03) : connectionToConnection ? .3 : .62
        context.strokeStyle = SURFACE
        context.lineWidth = lineWidth + 2.6
        context.lineCap = 'round'
        context.stroke()
        context.globalAlpha = lineAlpha
        context.strokeStyle = color
        context.lineWidth = lineWidth
        context.stroke()
        const arrowSize = focus && touchesFocus ? 6 : connectionToConnection ? 4 : 4.7
        const targetAngle = Math.atan2(endY - controlY, endX - controlX)
        drawArrow(context, endX, endY, targetAngle, color, arrowSize)
        if (isMutual) {
          const sourceAngle = Math.atan2(startY - controlY, startX - controlX)
          drawArrow(context, startX, startY, sourceAngle, color, arrowSize)
        }
        context.globalAlpha = 1
      }

      const ordered = [...nodes].sort((a, b) => {
        if (a.id === selectedId) return 1
        if (b.id === selectedId) return -1
        const rank = (node: SimNode) => node.kind === 'connection' ? 0 : node.kind === 'favorite' ? 1 : 2
        return rank(a) - rank(b)
      })
      const labelScale = Math.min(1.8, Math.max(0.8, nodeScale))
      for (const node of ordered) {
        const screen = screenById.get(node.id)
        if (!screen) continue
        const x = screen.x
        const y = screen.y
        if (x < -60 || x > width + 60 || y < -60 || y > height + 60) continue
        const queryMatch = normalizedQuery && node.id.includes(normalizedQuery)
        const communityDimmed = Boolean(communityMode && communityFocus && node.communityId !== communityFocus)
        const dimmed = (normalizedQuery && !queryMatch) || (focus && !neighbors.has(node.id)) || communityDimmed
        const selected = node.id === selectedId
        const hovered = node.id === hoverRef.current
        const radius = screen.radius * (selected ? 1.12 : 1)
        const isAnchor = node.kind !== 'connection'
        const alertColor = node.alertLevel === 'danger' ? ALERT_DANGER : ALERT_ATTENTION
        const closenessScore = closenessScoreFor(node)
        const proximityScore = isAnchor ? (anchorProximity.get(node.id) ?? 0) : closenessScore
        const investigated = investigationActive && investigationTargetSet.has(node.id)
        const isInvestigationCenter = investigated && investigationCenter === node.id
        const closenessAlpha = closenessMode && !isAnchor ? (selected || hovered ? 1 : 0.62 + (closenessScore / 100) * 0.38) : 1
        context.globalAlpha = (dimmed ? .16 : 1) * closenessAlpha

        if (closenessMode && proximityScore > 10) {
          const haloRadius = radius + 4 + (proximityScore / 100) * (isAnchor ? 18 : 14)
          context.beginPath()
          context.arc(x, y, haloRadius, 0, Math.PI * 2)
          context.fillStyle = `rgba(181, 138, 76, ${0.05 + (proximityScore / 100) * (isAnchor ? 0.24 : 0.3)})`
          context.fill()
        }
        if (!isAnchor) {
          context.beginPath()
          context.arc(x, y, radius + 2.4, 0, Math.PI * 2)
          context.fillStyle = SURFACE
          context.fill()
        }
        if (isAnchor) {
          context.save()
          context.shadowColor = 'rgba(16, 24, 40, .18)'
          context.shadowBlur = 16
          context.shadowOffsetY = 4
        }
        context.beginPath()
        context.arc(x, y, radius, 0, Math.PI * 2)
        if (node.kind === 'tracked') context.fillStyle = INK
        else if (node.kind === 'favorite') context.fillStyle = MUTUAL
        else if (communityMode && node.communityColor) context.fillStyle = withAlpha(node.communityColor, 0.16)
        else if (closenessMode) context.fillStyle = closenessScore >= 75 ? '#f0dcb6' : closenessScore >= 50 ? '#f7eeda' : closenessScore >= 25 ? '#fbf7ef' : '#ffffff'
        else if (toneById.get(node.id) === 'mutual') context.fillStyle = '#fbf4e7'
        else if (toneById.get(node.id) === 'following') context.fillStyle = '#edf6f0'
        else if (toneById.get(node.id) === 'follower') context.fillStyle = '#fbf0ed'
        else context.fillStyle = '#ffffff'
        context.fill()
        if (isAnchor) context.restore()
        if (communityMode && node.communityColor) {
          context.lineWidth = isAnchor ? 2.4 : 1.8
          context.strokeStyle = node.communityColor
        } else {
          context.lineWidth = node.kind === 'connection' ? 1.4 : 2
          const connectionTone = toneById.get(node.id)
          context.strokeStyle = node.favorite
            ? MUTUAL
            : node.kind === 'connection'
              ? connectionTone === 'mutual'
                ? '#c9a45f'
                : connectionTone === 'following'
                  ? '#7fb394'
                  : connectionTone === 'follower'
                    ? '#d79484'
                    : '#b4b8c0'
              : '#ffffff'
        }
        context.stroke()
        if (closenessMode && proximityScore >= 40) {
          const ringRadius = radius + 3 + (proximityScore / 100) * (isAnchor ? 12 : 10)
          context.beginPath()
          context.arc(x, y, ringRadius, 0, Math.PI * 2)
          context.strokeStyle = `rgba(181, 138, 76, ${0.18 + (proximityScore / 100) * (isAnchor ? 0.6 : 0.65)})`
          context.lineWidth = 1.2 + (proximityScore / 100) * (isAnchor ? 2.4 : 2.2)
          context.stroke()
          if (proximityScore >= 78) {
            context.beginPath()
            context.arc(x, y, ringRadius + 3, 0, Math.PI * 2)
            context.strokeStyle = `rgba(181, 138, 76, ${0.12 + (proximityScore / 100) * 0.35})`
            context.lineWidth = 1
            context.stroke()
          }
        }
        if (investigated) {
          const ringDistance = closenessMode && proximityScore > 10 ? 9 : 6
          context.beginPath()
          context.arc(x, y, radius + ringDistance, 0, Math.PI * 2)
          context.strokeStyle = '#8a6428'
          context.lineWidth = isInvestigationCenter ? 2.4 : 1.6
          context.setLineDash(isInvestigationCenter ? [] : [3, 3])
          context.stroke()
          context.setLineDash([])
          if (isInvestigationCenter) {
            context.beginPath()
            context.arc(x, y, radius + ringDistance + 3.5, 0, Math.PI * 2)
            context.strokeStyle = 'rgba(138, 100, 40, .4)'
            context.lineWidth = 1
            context.stroke()
          }
        }
        if (selected) {
          context.beginPath()
          context.arc(x, y, radius + 4.5, 0, Math.PI * 2)
          context.strokeStyle = INK
          context.lineWidth = 1.5
          context.stroke()
        } else if (hovered) {
          context.beginPath()
          context.arc(x, y, radius + 3, 0, Math.PI * 2)
          context.strokeStyle = 'rgba(23, 24, 27, .35)'
          context.lineWidth = 1.2
          context.stroke()
        }

        if (node.favorite) {
          const badgeX = x + radius * .72
          const badgeY = y - radius * .72
          const badgeScale = Math.max(0.62, zoomNodeScale)
          context.beginPath()
          context.arc(badgeX, badgeY, 6 * labelScale * badgeScale, 0, Math.PI * 2)
          context.fillStyle = MUTUAL
          context.fill()
          context.strokeStyle = SURFACE
          context.lineWidth = 1.2
          context.stroke()
          drawStar(context, badgeX, badgeY, 3.5 * labelScale * badgeScale, 1.6 * labelScale * badgeScale, '#ffffff')
        }

        if (flaggedSet.has(node.id)) {
          const badgeX = x - radius * .72
          const badgeY = y - radius * .72
          const badgeScale = Math.max(0.62, zoomNodeScale)
          const badgeRadius = 7 * labelScale * badgeScale
          const triangleSize = 4 * labelScale * badgeScale
          context.beginPath()
          context.arc(badgeX, badgeY, badgeRadius, 0, Math.PI * 2)
          context.fillStyle = alertColor
          context.fill()
          context.strokeStyle = SURFACE
          context.lineWidth = 1.2
          context.stroke()
          context.beginPath()
          context.moveTo(badgeX, badgeY - triangleSize)
          context.lineTo(badgeX + triangleSize, badgeY + triangleSize * 0.72)
          context.lineTo(badgeX - triangleSize, badgeY + triangleSize * 0.72)
          context.closePath()
          context.fillStyle = '#ffffff'
          context.fill()
          context.fillStyle = alertColor
          context.font = `700 ${Math.max(5, 6.5 * labelScale * badgeScale)}px 'DM Sans Variable', system-ui, sans-serif`
          context.textAlign = 'center'
          context.textBaseline = 'middle'
          context.fillText('!', badgeX, badgeY + triangleSize * 0.16)
        }

        const showLabel = isAnchor || hovered || selected || queryMatch || investigated
        if (showLabel) {
          context.font = `${isAnchor ? '600' : '500'} ${(isAnchor ? 11 : 10) * labelScale}px 'DM Sans Variable', system-ui, sans-serif`
          const text = privacyMode ? maskHandle(node.id) : `@${node.id}`
          const textWidth = context.measureText(text).width
          const padX = 5 * labelScale
          const labelHeight = (isAnchor ? 18 : 16) * labelScale
          const flaggedNode = flaggedSet.has(node.id)
          const flagSpace = flaggedNode ? labelHeight * 0.72 : 0
          const labelWidth = textWidth + padX * 2 + flagSpace
          const labelX = x - labelWidth / 2
          const labelY = y + radius + 8
          roundRect(context, labelX, labelY, labelWidth, labelHeight, 5 * labelScale)
          context.fillStyle = 'rgba(255, 255, 255, .94)'
          context.fill()
          context.strokeStyle = 'rgba(23, 24, 27, .08)'
          context.lineWidth = 1
          context.stroke()
          if (flaggedNode) {
            const flagX = labelX + padX + flagSpace * 0.3
            const flagY = labelY + labelHeight / 2
            const flagSize = labelHeight * 0.2
            context.beginPath()
            context.moveTo(flagX, flagY - flagSize)
            context.lineTo(flagX + flagSize, flagY + flagSize * 0.8)
            context.lineTo(flagX - flagSize, flagY + flagSize * 0.8)
            context.closePath()
            context.fillStyle = alertColor
            context.fill()
          }
          context.fillStyle = INK
          context.textAlign = 'center'
          context.textBaseline = 'middle'
          context.fillText(text, x + flagSpace / 2, labelY + labelHeight / 2 + .5)
        }
        context.globalAlpha = 1
      }
    }
    drawRef.current = draw
    draw()
  }, [activeClosenessScope, anchorProximity, closenessMode, communityFocus, communityMode, data?.communities, flaggedSet, freeMode, hoverRef, investigationActive, investigationCenter, investigationTargetSet, nodeScale, privacyMode, query, selectedId, size])

  useEffect(() => {
    if (!filterOpen) return
    const close = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Element && target.closest('.graph-filter-control')) return
      setFilterOpen(false)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [filterOpen])

  useEffect(() => {
    if (!investigationOpen) return
    const close = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Element && target.closest('.graph-investigate-control, .investigation-panel')) return
      setInvestigationOpen(false)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [investigationOpen])

  useEffect(() => {
    try { localStorage.setItem(FREE_MODE_KEY, freeMode ? '1' : '0') } catch { /* O modo funciona só nesta sessão. */ }
  }, [freeMode])

  useEffect(() => {
    nodeScaleRef.current = nodeScale
    try { localStorage.setItem(NODE_SCALE_KEY, String(nodeScale)) } catch { /* A escala continua nesta sessão. */ }
  }, [nodeScale])

  useEffect(() => {
    try { localStorage.setItem(CLOSENESS_MODE_KEY, closenessMode ? '1' : '0') } catch { /* O modo continua nesta sessão. */ }
  }, [closenessMode])

  useEffect(() => {
    try { localStorage.setItem(CLOSENESS_SCOPE_KEY, closenessScope) } catch { /* O escopo continua nesta sessão. */ }
  }, [closenessScope])

  useEffect(() => {
    try { localStorage.setItem(COMMUNITY_MODE_KEY, communityMode ? '1' : '0') } catch { /* O modo continua nesta sessão. */ }
  }, [communityMode])

  useEffect(() => {
    if (!communityFocus || !data?.communities) return
    if (!data.communities.some((community) => community.id === communityFocus)) setCommunityFocus('')
  }, [communityFocus, data])

  useEffect(() => {
    if (!selectedId) return
    panelRef.current?.scrollTo({ top: 0 })
  }, [selectedId])

  useEffect(() => {
    if (!data) return
    setInvestigationIds((current) => {
      const next = current.filter((id) => data.nodes.some((node) => node.id === id))
      return next.length === current.length ? current : next
    })
  }, [data])

  useEffect(() => {
    if (!selectedId) {
      setDossier(null)
      setDossierError('')
      setDossierLoading(false)
      return
    }
    let cancelled = false
    setDossierLoading(true)
    setDossierError('')
    loadDossier(selectedId)
      .then((value) => {
        if (cancelled) return
        setDossier(value)
        setNoteDraft(value.notes.note)
        setTagsDraft(value.notes.tags.join(', '))
        setNotesSaved(false)
      })
      .catch((error) => {
        if (cancelled) return
        setDossier(null)
        setDossierError(error instanceof Error ? error.message : 'Não consegui carregar o dossiê.')
      })
      .finally(() => {
        if (!cancelled) setDossierLoading(false)
      })
    return () => { cancelled = true }
  }, [favorites, selectedId, snapshots])

  useEffect(() => {
    try { localStorage.setItem(GLOBAL_FILTERS_KEY, JSON.stringify(globalFilters)) } catch { /* O filtro continua em memória. */ }
  }, [globalFilters])

  useEffect(() => {
    try { localStorage.setItem(NODE_FILTERS_KEY, JSON.stringify(nodeFilters)) } catch { /* Os filtros continuam em memória. */ }
  }, [nodeFilters])

  useEffect(() => () => cancelAnimationFrame(drawFrameRef.current), [])

  function saveFreePositions(nodes = nodesRef.current) {
    const saved = { ...freePositionsRef.current }
    for (const node of nodes) {
      if (!Number.isFinite(node.x) || !Number.isFinite(node.y)) continue
      saved[node.id] = { x: Number(node.x), y: Number(node.y) }
    }
    freePositionsRef.current = saved
    try { localStorage.setItem(FREE_POSITIONS_KEY, JSON.stringify(saved)) } catch { /* A posição continua em memória. */ }
  }

  async function handleSaveNotes() {
    if (!selectedNode) return
    setNotesSaving(true)
    setDossierError('')
    try {
      const notes = await saveDossierNotes(
        selectedNode.id,
        noteDraft,
        tagsDraft.split(',').map((tag) => tag.trim()).filter(Boolean),
      )
      setDossier((current) => current ? { ...current, notes } : current)
      setNotesSaved(true)
      window.setTimeout(() => setNotesSaved(false), 2500)
    } catch (error) {
      setDossierError(error instanceof Error ? error.message : 'Não consegui salvar a nota.')
    } finally {
      setNotesSaving(false)
    }
  }

  const relationshipCounts = useMemo(() => {
    if (!visibleGraph || !selectedNode) return { following: 0, followers: 0, mutual: 0 }
    let followingCount = 0
    let followersCount = 0
    let mutualCount = 0
    for (const edge of visibleGraph.edges) {
      if (edge.mutual) {
        if (edge.source === selectedNode.id || edge.target === selectedNode.id) {
          followingCount += 1
          followersCount += 1
          mutualCount += 1
        }
      } else if (edge.source === selectedNode.id) followingCount += 1
      else if (edge.target === selectedNode.id) followersCount += 1
    }
    return { following: followingCount, followers: followersCount, mutual: mutualCount }
  }, [selectedNode, visibleGraph])

  if (!hasData) {
    return (
      <section className="empty-workspace">
        <img className="empty-workspace__logo" src="/argos-logo.svg" alt="" aria-hidden="true" draggable={false} />
        <h2>Nenhum perfil para mapear</h2>
        <p>Faça a primeira verificação ou favorite um perfil para começar a construir o mapa de relações.</p>
        <div className="empty-workspace__actions">
          <button className="button button--accent" onClick={onScan}><ScanLine size={15} /> Nova verificação</button>
        </div>
      </section>
    )
  }

  return (
    <div className="graph-page">
      <section className="graph-card">
        <header className="graph-head">
          <div>
            <h2>Mapa de relações</h2>
            <p>{visibleGraph ? `${plural(visibleGraph.stats.tracked, 'monitorado', 'monitorados')} · ${plural(visibleGraph.stats.favorites, 'favorito', 'favoritos')} · ${plural(visibleGraph.stats.connections, 'conexão', 'conexões')} · ${plural(visibleGraph.stats.edges, 'relação', 'relações')}${investigationActive ? ' · investigação' : globalFilters.enabled ? ' · apenas relações' : ''}` : 'Montando o mapa…'}</p>
          </div>
          <div className="graph-actions">
            <div className={`graph-filter-control ${globalFilters.enabled ? 'is-active' : ''}`}>
              <button className={`graph-relations-toggle ${globalFilters.enabled ? 'is-active' : ''}`} onClick={() => setGlobalFilters((value) => ({ ...value, enabled: !value.enabled }))} aria-pressed={globalFilters.enabled} disabled={investigationActive} title={investigationActive ? 'Filtros pausados durante a investigação' : 'Mostrar apenas relações mútuas ou entre perfis monitorados'}>
                <Filter size={14} /> Apenas relações
              </button>
              <button className={`graph-filter-chevron ${globalFilters.enabled ? 'is-active' : ''}`} onClick={() => setFilterOpen((value) => !value)} aria-expanded={filterOpen} aria-label="Opções do filtro global" title={investigationActive ? 'Filtros pausados durante a investigação' : 'Opções do filtro'} disabled={investigationActive}>
                <ChevronDown size={14} />
              </button>
              {filterOpen && (
                <div className="graph-filter-popover">
                  <div className="graph-filter-popover__title">Filtro global</div>
                  <p className="graph-filter-popover__hint">{globalFilters.enabled ? 'Escolha o que aparece no grafo. Isso sobrescreve os filtros por nó.' : 'Marque uma opção para ativar o filtro global.'}</p>
                  <label className="graph-filter-option"><input type="checkbox" checked={globalFilters.following} onChange={() => updateGlobalOption({ following: !globalFilters.following })} /> Quem os perfis acompanhados seguem</label>
                  <label className="graph-filter-option"><input type="checkbox" checked={globalFilters.followers} onChange={() => updateGlobalOption({ followers: !globalFilters.followers })} /> Quem segue os perfis acompanhados</label>
                  <label className="graph-filter-option"><input type="checkbox" checked={globalFilters.mutual} onChange={() => updateGlobalOption({ mutual: !globalFilters.mutual })} /> Relações mútuas</label>
                  <div className="graph-filter-divider" />
                  <label className="graph-filter-option"><input type="checkbox" checked={globalFilters.connectProfiles} onChange={() => updateGlobalOption({ connectProfiles: !globalFilters.connectProfiles })} /> Caminhos entre perfis</label>
                  <p className="graph-filter-popover__subhint">Mantém pessoas que fazem ponte entre dois ou mais perfis acompanhados.</p>
                  <button className="text-button" onClick={() => updateGlobalOption(DEFAULT_GLOBAL_FILTERS)}>Restaurar filtro</button>
                </div>
              )}
            </div>
            <label className="graph-search">
              <Search size={14} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter') return
                  const normalized = query.trim().toLowerCase().replace(/^@/, '')
                  const node = nodesRef.current.find((item) => item.id.includes(normalized))
                  if (node) centerOn(node)
                }}
                placeholder="Buscar perfil…"
                data-privacy-handle
                aria-label="Buscar no grafo"
              />
              {query && <button type="button" aria-label="Limpar busca" onClick={() => setQuery('')}><X size={12} /></button>}
            </label>
            <div className={`graph-investigate-control ${investigationEnabled ? 'is-active' : ''}`}>
              <button
                className={`graph-investigate-toggle ${investigationEnabled ? 'is-active' : ''}`}
                onClick={() => {
                  const next = !investigationEnabled
                  setInvestigationEnabled(next)
                  if (next && investigationIds.length < 2) setInvestigationOpen(true)
                }}
                aria-pressed={investigationEnabled}
                title="Ativar ou desativar a investigação"
              >
                <Waypoints size={14} /> Investigar
              </button>
              <button
                className={`graph-investigate-chevron ${investigationOpen ? 'is-active' : ''}`}
                onClick={() => setInvestigationOpen((value) => !value)}
                aria-expanded={investigationOpen}
                aria-label="Configurar investigação"
                title="Configurar investigação"
              >
                <ChevronDown size={14} />
              </button>
            </div>
            <button className={`button button--outline button--small graph-closeness-toggle ${closenessMode ? 'is-active' : ''}`} onClick={() => setClosenessMode((value) => !value)} aria-pressed={closenessMode} title="Ver um mapa de calor e o ranking de proximidade das pessoas">
              <Flame size={14} /> Proximidade
            </button>
            <button className={`button button--outline button--small graph-community-toggle ${communityMode ? 'is-active' : ''}`} onClick={() => { setCommunityMode((value) => !value); setCommunityFocus('') }} aria-pressed={communityMode} title="Colorir o grafo por comunidades e isolar grupos">
              <Shapes size={14} /> Comunidades
            </button>
            <button className={`button button--outline button--small graph-free-toggle ${freeMode ? 'is-active' : ''}`} onClick={() => setFreeMode((value) => !value)} aria-pressed={freeMode} title={freeMode ? 'Desligar arrasto livre' : 'Arraste com física: conexões reagem e perfis acompanhados ficam fixos'}>
              <Move size={14} /> Arrasto livre
            </button>
            <button className="button button--outline button--small" onClick={reorganize} disabled={freeMode} title={freeMode ? 'Desligue o arrasto livre para reorganizar' : 'Reorganizar o grafo'}><RefreshCw size={14} /> Reorganizar</button>
            <button className="button button--outline button--small" onClick={() => fitToView(true)}><Maximize2 size={14} /> Ajustar</button>
            <label className="graph-node-scale" title="Escala dos nós do grafo">
              <CircleDot size={14} />
              <input
                type="range"
                min={MIN_NODE_SCALE}
                max={MAX_NODE_SCALE}
                step={0.05}
                value={nodeScale}
                onChange={(event) => setNodeScale(Number(event.target.value))}
                aria-label="Tamanho dos nós"
              />
              <span>{Math.round(nodeScale * 100)}%</span>
            </label>
          </div>
        </header>
        <div className="graph-canvas-wrap" ref={wrapperRef}>
          <canvas
            ref={canvasRef}
            className="graph-canvas"
            aria-label="Grafo de relações entre perfis"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={() => { if (!dragRef.current) { hoverRef.current = null; requestDraw() } }}
          />
          <div className="graph-legend">
            <span><i className="graph-edge is-following" /> segue</span>
            <span><i className="graph-edge is-follower" /> seguidor</span>
            <span><i className="graph-edge is-mutual" /> mútuo</span>
            <span><Star size={11} fill="currentColor" /> favorito</span>
            <span><TriangleAlert size={11} /> alerta</span>
          </div>
          {freeMode && <div className="graph-free-note"><Move size={12} /> Arraste um perfil: as conexões reagem, os acompanhados ficam fixos.</div>}
          {closenessMode && (
            <aside className="closeness-panel">
              <div className="closeness-panel__head">
                <strong>Mais próximos</strong>
                <select value={activeClosenessScope} onChange={(event) => setClosenessScope(event.target.value)} aria-label="Escopo da proximidade">
                  <option value="all">Rede inteira</option>
                  {closenessAnchors.map((anchor) => <option key={anchor.id} value={anchor.id}>@{anchor.id}</option>)}
                </select>
              </div>
              <div className="closeness-panel__scale"><span>distante</span><i /><span>íntimo</span></div>
              <p className="closeness-panel__hint">Tamanho/cor = proximidade. Anel dos acompanhados = centralidade na rede. Contorno = tipo de relação.</p>
              {closenessRanking.length === 0 ? (
                <p className="closeness-panel__empty">Nenhuma conexão com proximidade neste recorte.</p>
              ) : (
                <div className="closeness-panel__list">
                  {closenessRanking.map((row, index) => (
                    <button
                      key={row.node.id}
                      type="button"
                      className="closeness-row"
                      onClick={() => {
                        const node = nodesRef.current.find((item) => item.id === row.node.id)
                        if (node) centerOn(node)
                      }}
                    >
                      <span className="closeness-row__rank">{index + 1}</span>
                      <span className="closeness-row__main">
                        <strong>@{row.node.id}</strong>
                        <small>{TIER_LABELS[row.tier]}{row.mutual ? ' · mútuo' : ''}{activeClosenessScope !== 'all' ? ` · geral ${row.overall}` : ''}</small>
                        <i><b style={{ width: `${row.score}%` }} /></i>
                      </span>
                      <span className="closeness-row__score">{row.score}</span>
                    </button>
                  ))}
                </div>
              )}
            </aside>
          )}
          {investigationOpen && (
            <aside className="investigation-panel">
              <div className="investigation-panel__head">
                <div>
                  <strong>Investigar relações</strong>
                  <span>{investigationIds.length} {investigationIds.length === 1 ? 'perfil selecionado' : 'perfis selecionados'}</span>
                </div>
              </div>

              {investigationIds.length > 0 && (
                <div className="investigation-targets">
                  {investigationIds.map((id) => (
                    <button type="button" className="investigation-chip" key={id} onClick={() => toggleInvestigationTarget(id)} title={`Remover @${id}`}>
                      @{id}
                      {!investigationAllPairs && investigationIds.length > 2 && investigationCenter === id && <span className="investigation-chip__center">centro</span>}
                      <X size={11} />
                    </button>
                  ))}
                </div>
              )}

              {investigationIds.length > 2 && (
                <label className="investigation-mode">
                  <span>Analisar</span>
                  <select
                    value={investigationAllPairs ? 'all' : (investigationCenter ?? investigationIds[0] ?? '')}
                    onChange={(event) => {
                      if (event.target.value === 'all') {
                        setInvestigationAllPairs(true)
                      } else {
                        setInvestigationAllPairs(false)
                        setInvestigationCenterId(event.target.value)
                      }
                    }}
                    aria-label="Modo de investigação"
                  >
                    <option value="all">Todos os pares entre si</option>
                    {investigationIds.map((id) => <option key={id} value={id}>A partir de @{id}</option>)}
                  </select>
                </label>
              )}

              <div className="investigation-quick">
                <span>Perfis monitorados</span>
                <div>
                  {investigationAnchors.map((anchor) => (
                    <button
                      key={anchor.id}
                      type="button"
                      className={`investigation-anchor ${investigationIds.includes(anchor.id) ? 'is-active' : ''}`}
                      onClick={() => toggleInvestigationTarget(anchor.id)}
                      aria-pressed={investigationIds.includes(anchor.id)}
                    >
                      @{anchor.id}
                      {anchor.private && <Lock size={10} />}
                    </button>
                  ))}
                </div>
              </div>

              <div className="investigation-search">
                <Search size={13} />
                <input
                  value={investigationQuery}
                  onChange={(event) => setInvestigationQuery(event.target.value)}
                  placeholder="Buscar qualquer perfil do grafo…"
                  data-privacy-handle
                  aria-label="Buscar perfil para investigar"
                />
                {investigationQuery && <button type="button" aria-label="Limpar busca" onClick={() => setInvestigationQuery('')}><X size={11} /></button>}
                {investigationSearchResults.length > 0 && (
                  <div className="investigation-results">
                    {investigationSearchResults.map((node) => (
                      <button
                        key={node.id}
                        type="button"
                        onClick={() => {
                          toggleInvestigationTarget(node.id)
                          setInvestigationQuery('')
                        }}
                      >
                        <span>@{node.id}</span>
                        <small>{node.kind === 'tracked' ? 'monitorado' : node.kind === 'favorite' ? 'favorito' : 'conexão'}</small>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {investigationResult ? (
                <div className="investigation-summary">
                  <strong>
                    {investigationResult.nodes.filter((node) => node.kind === 'connection').length} conexões no recorte · {investigationResult.edges.length} relações
                  </strong>
                  <div className="investigation-pairs">
                    {investigationResult.pairs.map((pair) => (
                      <span key={`${pair.source}-${pair.target}`}>
                        @{pair.source} ↔ @{pair.target}: <em>{pair.distance === null ? 'sem caminho' : `${pair.distance} ${pair.distance === 1 ? 'passo' : 'passos'}`}</em>
                      </span>
                    ))}
                  </div>
                  <small>
                    {investigationAllPairs
                      ? 'Todos os pares entre os perfis selecionados entram no recorte.'
                      : `Somente os caminhos de @${investigationCenter} para os outros perfis entram no recorte.`}
                  </small>
                  <small>
                    {freeMode
                      ? 'Arrasto livre: as posições salvas foram preservadas.'
                      : 'O grafo está reorganizado para destacar os caminhos.'}
                  </small>
                </div>
              ) : (
                <p className="investigation-hint">
                  Escolha pelo menos 2 perfis para isolar o subgrafo com os menores caminhos entre eles.
                </p>
              )}

              <div className="investigation-footer">
                <button className="text-button" onClick={() => { setInvestigationIds([]); setInvestigationQuery(''); setInvestigationAllPairs(false); setInvestigationCenterId(''); setInvestigationEnabled(false) }}>Limpar</button>
                <button className="text-button" onClick={() => {
                  setInvestigationIds([])
                  setInvestigationQuery('')
                  setInvestigationOpen(false)
                  setInvestigationEnabled(false)
                  setInvestigationAllPairs(false)
                  setInvestigationCenterId('')
                }}>Sair</button>
              </div>
            </aside>
          )}
          <div className="graph-zoom">
            <button aria-label="Aproximar" onClick={() => zoomAt(size.width / 2, size.height / 2, 1.22)}><Plus size={14} /></button>
            <button aria-label="Afastar" onClick={() => zoomAt(size.width / 2, size.height / 2, 0.82)}><Minus size={14} /></button>
          </div>
          {communityMode && (data?.communities?.length ?? 0) > 0 && (
            <aside className="graph-communities">
              <header>
                <div><strong>Comunidades</strong><small>{data?.communities?.length} grupos detectados</small></div>
                {communityFocus && <button className="text-button" onClick={() => setCommunityFocus('')}>Ver todas</button>}
              </header>
              <div className="graph-communities__list">
                {data?.communities?.map((community) => (
                  <button
                    type="button"
                    key={community.id}
                    className={`graph-community-row ${communityFocus === community.id ? 'is-active' : ''}`}
                    onClick={() => setCommunityFocus((current) => current === community.id ? '' : community.id)}
                  >
                    <i style={{ background: community.color }} />
                    <span>
                      <strong>{community.label}</strong>
                      <small>{community.size} perfis · {community.trackedCount} monitorados · {community.connectionCount} conexões</small>
                    </span>
                  </button>
                ))}
              </div>
              <p>Clique em um grupo para isolar; clique de novo para voltar.</p>
            </aside>
          )}
          {visibleGraph?.truncated && (
            <div className="graph-truncated">
              Mostrando {visibleGraph.stats.connections} de {visibleGraph.stats.totalConnections} conexões. O mapa prioriza quem conecta mais perfis monitorados.
            </div>
          )}
          {loading && <div className={`graph-status ${data ? 'is-compact' : ''}`}><span className="spinner spinner--dark" />{data ? 'Atualizando relações…' : 'Montando o mapa…'}</div>}
          {error && (
            <div className="graph-status graph-status--error">
              <span>{error}</span>
              <button className="text-button" onClick={() => setReloadKey((value) => value + 1)}>Tentar de novo</button>
            </div>
          )}
          {selectedNode && (
            <aside ref={panelRef} className={`graph-panel ${dossier && dossier.handle === selectedNode.id ? 'has-dossier' : ''}`}>
              <div className="graph-panel__head">
                <span className="graph-panel__avatar">{selectedNode.id.slice(0, 1).toUpperCase()}{flaggedSet.has(selectedNode.id) && <span className="alert-mark alert-mark--avatar"><TriangleAlert size={11} /></span>}</span>
                <div>
                  <strong>@{selectedNode.id}</strong>
                  <span>
                    {selectedNode.kind === 'tracked' ? 'Perfil monitorado' : selectedNode.kind === 'favorite' ? 'Favorito' : 'Conexão'}
                    {selectedNode.private && <span className="graph-private-badge"><Lock size={10} /> privado</span>}
                    {communityMode && selectedNode.communityId && (() => {
                      const community = data?.communities?.find((item) => item.id === selectedNode.communityId)
                      return community ? <span className="graph-community-badge" style={{ borderColor: community.color, color: community.color }}>{community.label}</span> : null
                    })()}
                  </span>
                </div>
                <button className={`icon-button graph-alert-toggle ${flaggedSet.has(selectedNode.id) ? 'is-alert' : ''}`} onClick={() => onToggleFlag(selectedNode.id)} aria-label={flaggedSet.has(selectedNode.id) ? `Remover alerta de @${selectedNode.id}` : `Sinalizar @${selectedNode.id} para atenção`} title={flaggedSet.has(selectedNode.id) ? 'Remover alerta' : 'Sinalizar para atenção'}>
                  <TriangleAlert size={15} />
                </button>
                <button className="icon-button" aria-label="Fechar detalhes" onClick={() => setSelectedId('')}><X size={15} /></button>
              </div>

              {flaggedSet.has(selectedNode.id) && (
                <div className={`dossier-alert ${dossier?.alert?.level === 'danger' ? 'is-danger' : ''}`}>
                  <TriangleAlert size={13} />
                  <span><strong>{dossier?.alert?.level === 'danger' ? 'Perigo' : 'Atenção'}</strong>{dossier?.alert?.reason ? ` · ${dossier.alert.reason}` : ' · perfil sinalizado'}</span>
                </div>
              )}

              {dossier?.identity?.formerHandles && dossier.identity.formerHandles.length > 0 && (
                <div className="dossier-identity">
                  <span>Já usou</span>
                  <strong>{dossier.identity.formerHandles.map((handle) => `@${handle}`).join(', ')}</strong>
                </div>
              )}

              {dossierLoading && <div className="dossier-loading"><span className="spinner spinner--dark" /> Carregando dossiê…</div>}
              {dossierError && <p className="graph-panel__note dossier-error">{dossierError}</p>}
              {(selectedNode.private || dossier?.private) && (
                <div className="dossier-private">
                  <Lock size={14} />
                  <div>
                    <strong>Perfil privado</strong>
                    <span>{dossier?.hasData ? 'Perfil privado; os dados salvos podem estar desatualizados e novas verificações podem falhar.' : 'Adicionado manualmente; seguidores e seguindo não foram importados. Ele aparece como ponto de referência no grafo.'}</span>
                  </div>
                </div>
              )}

              {dossier && dossier.handle === selectedNode.id ? (
                <>
                  {dossier.closeness && (
                    <section className="dossier-score">
                      <div className="dossier-score__top">
                        <div>
                          <span className="dossier-eyebrow">Proximidade geral</span>
                          <div className="dossier-score__number">{dossier.closeness.score}<small>/100</small></div>
                        </div>
                        <span className={`dossier-tier is-${dossier.closeness.tier}`}>{TIER_LABELS[dossier.closeness.tier]}</span>
                      </div>
                      <div className="dossier-score__bar"><i style={{ width: `${dossier.closeness.score}%` }} /></div>
                      <div className="dossier-components">
                        {CLOSENESS_COMPONENTS.map(([key, label]) => (
                          <div className="dossier-component" key={key}>
                            <span>{label}</span>
                            <i><b style={{ width: `${dossier.closeness!.components[key]}%` }} /></i>
                            <strong>{dossier.closeness!.components[key]}</strong>
                          </div>
                        ))}
                      </div>
                      <p className="dossier-hint">Mútuo com {dossier.closeness.mutualAnchors} de {dossier.closeness.anchorCount} {dossier.closeness.anchorCount === 1 ? 'perfil conectado' : 'perfis conectados'}.</p>
                      {activeClosenessScope !== 'all' && (() => {
                        const relation = dossier.relationships.find((item) => item.id === activeClosenessScope)
                        if (!relation || relation.score <= 0) return null
                        return <p className="dossier-scope">Com @{activeClosenessScope}: <strong>{relation.score}</strong> · {TIER_LABELS[scoreTier(relation.score)]}</p>
                      })()}
                    </section>
                  )}

                  {dossier.isAnchor ? (
                    <>
                      <div className="graph-panel__metrics">
                        <span><small>Seguidores</small><strong>{dossier.hasData ? (dossier.followersCount ?? 0) : '—'}</strong></span>
                        <span><small>Seguindo</small><strong>{dossier.hasData ? (dossier.followingCount ?? 0) : '—'}</strong></span>
                      </div>
                      {dossier.closest.length > 0 && (
                        <section className="dossier-section">
                          <h3>Mais próximos de @{dossier.handle}</h3>
                          <div className="dossier-closest">
                            {dossier.closest.map((item, index) => (
                              <button
                                key={item.id}
                                type="button"
                                className="dossier-closest__row"
                                onClick={() => {
                                  const node = nodesRef.current.find((candidate) => candidate.id === item.id)
                                  if (node) centerOn(node)
                                }}
                              >
                                <span>{index + 1}</span>
                                <strong>@{item.id}</strong>
                                <small>{item.mutual ? 'mútuo' : 'conexão'}{item.overall !== item.score ? ` · geral ${item.overall}` : ''}</small>
                                <i><b style={{ width: `${item.score}%` }} /></i>
                                <em>{item.score}</em>
                              </button>
                            ))}
                          </div>
                        </section>
                      )}
                    </>
                  ) : (
                    <>
                      <div className="dossier-stats">
                        <span><small>Primeira vez</small><strong>{dossier.summary.firstSeen ? formatDate(dossier.summary.firstSeen) : '—'}</strong></span>
                        <span><small>Última vez</small><strong>{dossier.summary.lastSeen ? formatDate(dossier.summary.lastSeen) : '—'}</strong></span>
                        <span><small>Verificações</small><strong>{dossier.summary.scansPresent}/{dossier.summary.scansTotal}</strong></span>
                        <span><small>Primeiro mútuo</small><strong>{dossier.summary.mutualSince ? formatDate(dossier.summary.mutualSince) : '—'}</strong></span>
                      </div>

                      {dossier.relationships.length > 0 && (
                        <section className="dossier-section">
                          <h3>Relações com monitorados</h3>
                          <div className="dossier-relations">
                            {dossier.relationships.map((relation) => (
                              <div className="dossier-relation" key={relation.id}>
                                <span className={`dossier-relation__dot is-${relation.mutual ? 'mutual' : relation.follows ? 'following' : relation.followedBy ? 'follower' : 'none'}`} />
                                <span className="dossier-relation__id">@{relation.id}</span>
                                <span className="dossier-relation__label">{relationshipLabel(relation)}</span>
                                {relation.score > 0 && <span className="dossier-relation__score">{relation.score}</span>}
                              </div>
                            ))}
                          </div>
                        </section>
                      )}

                      {dossier.closeness && dossier.closeness.anchorCount > 1 && (
                        <section className="dossier-bridge">
                          <div className="dossier-bridge__head">
                            <GitBranch size={14} />
                            <strong>Ponte</strong>
                            {dossier.closeness.critical && <span className="dossier-bridge__critical">crítica</span>}
                          </div>
                          <p>Conecta {dossier.closeness.anchorCount} perfis acompanhados e forma {dossier.closeness.bridgePairs} {dossier.closeness.bridgePairs === 1 ? 'par de caminho' : 'pares de caminho'}.</p>
                          {dossier.closeness.critical && <small>Sem essa pessoa, dois ou mais perfis ficam sem caminho entre si.</small>}
                        </section>
                      )}
                    </>
                  )}

                  {dossier.events.length > 0 && (
                    <section className="dossier-section">
                      <h3>Linha do tempo</h3>
                      <div className="dossier-timeline">
                        {dossier.events.slice(0, 8).map((event, index) => (
                          <div className="dossier-event" key={`${event.at}-${event.account}-${event.type}-${index}`}>
                            <span className="dossier-event__date">{formatDate(event.at)}</span>
                            <span className="dossier-event__text">{eventLabel(event)}{event.partial && <em>parcial</em>}</span>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  <section className="dossier-notes">
                    <h3><StickyNote size={13} /> Notas</h3>
                    <textarea
                      value={noteDraft}
                      onChange={(event) => { setNoteDraft(event.target.value); setNotesSaved(false) }}
                      placeholder="Anotações locais sobre essa pessoa…"
                      rows={3}
                    />
                    <input
                      value={tagsDraft}
                      onChange={(event) => { setTagsDraft(event.target.value); setNotesSaved(false) }}
                      placeholder="tags separadas por vírgula"
                      aria-label="Tags"
                    />
                    <div className="dossier-notes__footer">
                      <button className="button button--outline button--small" onClick={handleSaveNotes} disabled={notesSaving}>{notesSaving ? 'Salvando…' : 'Salvar nota'}</button>
                      {notesSaved && <span className="dossier-notes__saved">Salvo</span>}
                    </div>
                  </section>
                </>
              ) : (
                <>
                  {selectedNode.tracked ? (
                    <div className="graph-panel__metrics">
                      <span><small>Seguidores</small><strong>{selectedNode.hasData ? (selectedNode.followersCount ?? 0) : '—'}</strong></span>
                      <span><small>Seguindo</small><strong>{selectedNode.hasData ? (selectedNode.followingCount ?? 0) : '—'}</strong></span>
                    </div>
                  ) : (
                    <p className="graph-panel__note">{selectedNode.kind === 'favorite' ? 'Favorito ainda sem verificação própria.' : 'Conexão encontrada nas listas salvas.'}</p>
                  )}
                  <div className="graph-panel__relations">
                    <span><strong>{relationshipCounts.following}</strong> segue</span>
                    <span><strong>{relationshipCounts.followers}</strong> seguidores</span>
                    <span><strong>{relationshipCounts.mutual}</strong> {relationshipCounts.mutual === 1 ? 'mútuo' : 'mútuos'}</span>
                  </div>
                </>
              )}

              {selectedNode.capturedAt && <p className="graph-panel__date">Última verificação em {formatDate(selectedNode.capturedAt)} às {formatTime(selectedNode.capturedAt)}</p>}
              <div className="graph-panel__filters">
                <span className="graph-panel__filters-title">Mostrar neste nó</span>
                <div className="graph-node-filters">
                  <button className={`graph-node-filter ${selectedFilter.following ? 'is-active' : ''}`} onClick={() => toggleNodeFilter('following')} disabled={globalFilters.enabled} aria-pressed={selectedFilter.following}>Segue</button>
                  <button className={`graph-node-filter ${selectedFilter.followers ? 'is-active' : ''}`} onClick={() => toggleNodeFilter('followers')} disabled={globalFilters.enabled} aria-pressed={selectedFilter.followers}>Seguidores</button>
                  <button className={`graph-node-filter ${selectedFilter.mutual ? 'is-active' : ''}`} onClick={() => toggleNodeFilter('mutual')} disabled={globalFilters.enabled} aria-pressed={selectedFilter.mutual}>Mútuos</button>
                </div>
                {globalFilters.enabled && <p className="graph-panel__filter-note">O filtro global “Apenas relações” está ativo.</p>}
              </div>
              <div className="graph-panel__actions">
                <button className="button button--accent button--small" onClick={() => onScanProfile(selectedNode.id)}><ScanLine size={14} /> Verificar</button>
                <button className="button button--outline button--small" onClick={() => onToggleFavorite(selectedNode.id)}><Star size={14} fill={favoriteSet.has(selectedNode.id) ? 'currentColor' : 'none'} /> {favoriteSet.has(selectedNode.id) ? 'Remover favorito' : 'Favoritar'}</button>
                {selectedNode.tracked && <button className="text-button" onClick={() => onOpenProfile(selectedNode.id)}>Abrir painel <span aria-hidden="true">→</span></button>}
                <a className="graph-panel__external" href={`https://www.instagram.com/${encodeURIComponent(selectedNode.id)}/`} target="_blank" rel="noreferrer">Instagram <ArrowUpRight size={13} /></a>
              </div>
            </aside>
          )}
        </div>
      </section>
    </div>
  )
}
