/**
 * 画布上的「导图树」：主干边连起来的连通块。
 *
 * 一张画布可以摆好几棵互不相干的导图树（几个根卡，各带自己的子树）。AI 只该看
 * 用户正看着的那张卡所在的这一棵——别的树跟这个问题多半无关，塞进上下文里既贵，
 * 又会把它往不相关的内容上带。
 *
 * 跨树的支线只把**那一头的单张卡**带过来，不连带它整棵树：否则「关联一张卡」
 * 就等于把另一棵树整个拉进来，支线一多上下文又回到整张画布。
 *
 * 这里全是纯函数（不读盘、不依赖宿主），单测可以直接喂一个 doc。
 */
import { BRANCH_NAMES, isTrunkEdge } from '../client/edges.js'

/** 跨树支线最多附几张；再多就说明那些树是主线，让用户明确要「整张画布」。 */
const STRAY_MAX = 12

/** 支线种类名（`type` 优先，老数据 `kind:'related'` 落到「关联」）。 */
export function branchNameOf(edge) {
  if (!edge) return '支线'
  return BRANCH_NAMES[edge.type] || (edge.kind === 'related' ? '关联' : '支线')
}

/**
 * 全部导图树 = 主干连通块，按卡片在文件里的顺序排。
 * 根卡 = 这棵树里没有主干父卡的那张（老数据 `kind:'related'` 是支线，不算父子）。
 */
export function trunkTrees(doc) {
  const cards = Array.isArray(doc?.cards) ? doc.cards : []
  const edges = Array.isArray(doc?.edges) ? doc.edges : []
  const known = new Set(cards.map((card) => card.id))
  const parent = new Map(cards.map((card) => [card.id, card.id]))

  const find = (id) => {
    let cursor = id
    while (parent.get(cursor) !== cursor) {
      parent.set(cursor, parent.get(parent.get(cursor)))
      cursor = parent.get(cursor)
    }
    return cursor
  }
  const union = (a, b) => {
    const rootA = find(a)
    const rootB = find(b)
    if (rootA !== rootB) parent.set(rootA, rootB)
  }

  const hasTrunkParent = new Set()
  for (const edge of edges) {
    if (!isTrunkEdge(edge) || !known.has(edge.from) || !known.has(edge.to)) continue
    union(edge.from, edge.to)
    hasTrunkParent.add(edge.to)
  }

  const groups = new Map()
  for (const card of cards) {
    const root = find(card.id)
    if (!groups.has(root)) groups.set(root, [])
    groups.get(root).push(card.id)
  }

  const trees = []
  for (const ids of groups.values()) {
    const rootId = ids.find((id) => !hasTrunkParent.has(id)) || ids[0]
    trees.push({ rootId, ids, size: ids.length })
  }
  return trees
}

/**
 * 选中卡片时 AI 该看什么。
 * 返回 null = 不用收窄（没选中卡 / 整张画布只有一棵树 / 选中的是散卡、身边没有树）。
 *
 * - `ids`      这棵树里的卡（不含跨树支线带过来的单张卡）
 * - `allIds`   `ids` + 那些单张卡（`mindmap_read` 过滤清单用得到）
 * - `strays`   跨树支线另一头的单张卡 `{ id, edge }`
 * - `rootId`   用户正在看的那棵树的根卡（新建卡默认挂这里）
 * - `otherTrees` / `otherCards` 没附上的树与卡的数量（只说数量，不给内容）
 */
export function treeScope(doc, focusIds) {
  const cards = Array.isArray(doc?.cards) ? doc.cards : []
  const edges = Array.isArray(doc?.edges) ? doc.edges : []
  if (!cards.length) return null
  // 一条主干都没有 = 全是散卡，谈不上「树」，不收窄（否则选一张卡就只剩这一张）
  if (!edges.some((edge) => isTrunkEdge(edge))) return null
  const trees = trunkTrees(doc)
  if (trees.length <= 1) return null

  const treeOf = new Map()
  trees.forEach((tree, index) => {
    for (const id of tree.ids) treeOf.set(id, index)
  })
  const focus = (Array.isArray(focusIds) ? focusIds : [])
    .map((id) => String(id || ''))
    .filter((id) => treeOf.has(id))
  if (!focus.length) return null

  const picked = new Set(focus.map((id) => treeOf.get(id)))

  // 选中的卡自己不挂主干（题解的答案卡那种）：它是一棵「单卡树」，而用户真正在问的
  // 是它支线连着的那道题——把那一头所在的树当范围，卡片本身也留在范围里。
  const anchorOf = new Map()
  for (const index of [...picked]) {
    if (trees[index].ids.length !== 1) continue
    const lone = trees[index].ids[0]
    for (const edge of edges) {
      if (isTrunkEdge(edge)) continue
      if (edge.from !== lone && edge.to !== lone) continue
      const otherTree = treeOf.get(edge.from === lone ? edge.to : edge.from)
      if (otherTree === undefined || otherTree === index) continue
      picked.add(otherTree)
      anchorOf.set(lone, otherTree)
      break
    }
  }

  // 选中的卡自己就不是一棵树（单卡连通块），也没锚到任何一棵真树上：
  // 没有可收窄的范围，照旧给整张画布——否则 AI 面前只剩这一张卡，比原来更糟。
  if (![...picked].some((index) => trees[index].ids.length > 1)) return null

  const ids = new Set()
  for (const index of picked) {
    for (const id of trees[index].ids) ids.add(id)
  }
  for (const id of focus) ids.add(id)

  // 跨树支线：两端只有一头在范围里，另一头就是「外挂的单张卡」
  const strays = []
  let dropped = 0
  for (const edge of edges) {
    if (isTrunkEdge(edge)) continue
    const fromIn = ids.has(edge.from)
    const toIn = ids.has(edge.to)
    if (fromIn === toIn) continue
    const outer = fromIn ? edge.to : edge.from
    if (!treeOf.has(outer)) continue
    if (strays.some((item) => item.id === outer)) continue
    if (strays.length >= STRAY_MAX) {
      dropped += 1
      continue
    }
    strays.push({ id: outer, edge })
  }

  const allIds = new Set(ids)
  for (const item of strays) allIds.add(item.id)

  let otherCards = 0
  for (let index = 0; index < trees.length; index += 1) {
    if (!picked.has(index)) otherCards += trees[index].size
  }

  // 挂新卡默认挂到「用户正在看的那棵树」的根卡下：按选中顺序，第一张落在真树上的算；
  // 都不在真树上（散卡 / 答案卡）就用它锚到的那棵，再不行用范围里最大的那棵。
  const realTrees = [...picked].filter((index) => trees[index].ids.length > 1)
  const firstReal = focus
    .map((id) => anchorOf.get(id) ?? treeOf.get(id))
    .find((index) => trees[index].ids.length > 1)
  const primary = firstReal ?? realTrees.reduce((a, b) => (trees[b].size > trees[a].size ? b : a))

  return {
    ids,
    allIds,
    strays,
    dropped,
    rootId: trees[primary].rootId,
    // 排序只为让 scopeKey 稳定：同样的几棵树不管先选哪张，算出来是同一个键
    roots: [...picked].map((index) => trees[index].rootId).sort(),
    trees,
    otherTrees: trees.length - picked.size,
    otherCards,
  }
}
