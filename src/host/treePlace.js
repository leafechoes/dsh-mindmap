/**
 * 生成 / Agent 加图时，把**新长出来的导图树**摆到已有内容的右边或下面，别压在旧树上。
 *
 * 为什么要有这一层：`applyPlan` 给新卡定位时基准点是「挂载卡右边 90px」或 `(0,0)`
 * （`mode:'new'`），它只排这一批新卡，不知道整张图画布上已经有多少东西；
 * 一份新材料如果自己长成一棵新树，就会直接压在旧树上（实测「123」里 FORTRAN 那棵
 * 就压在有机化学那棵上）。
 *
 * 规则和「排版」里的树间分开保持一致：留 120 的缝；按导图样式选方向——
 * 向下分层（`down`）往下排（左对齐），其余样式（向右 / 左右发散 / 上下发散 / 环形）往右排（上对齐）。
 * 只平移**新树**，旧卡一个字节都不动。
 */
const TREE_GAP = 120

/**
 * 主干边 + 解答支线算「同一棵树」；其余支线（推导/对比/举例/关联）不算，免得把两棵树粘成一棵。
 * 和客户端 `layouts.js` 的 `indexTree` 对「解答支线借位」的处理一致。
 */
export function isParentEdge(edge) {
  if (!edge) return false
  if (edge.kind === 'related') return false
  if (edge.kind === 'branch') return edge.type === 'answer'
  return true
}

/** 一批卡的包围盒；没有坐标就返回 null。 */
function boxOf(ids, byId) {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const id of ids) {
    const card = byId.get(id)
    if (!card) continue
    const x = Number(card.x)
    const y = Number(card.y)
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    const w = Number(card.w) || 240
    const h = Number(card.h) || 60
    if (x < x0) x0 = x
    if (y < y0) y0 = y
    if (x + w > x1) x1 = x + w
    if (y + h > y1) y1 = y + h
  }
  if (!Number.isFinite(x0) || !Number.isFinite(y0)) return null
  return { x0, y0, x1, y1 }
}

/**
 * @param {Array} existingCards 画布上原有的卡
 * @param {Array} newCards      这一批新加的卡（会就地改 x/y）
 * @param {Array} newEdges      这一批新加的边
 * @param {string} layoutStyle  导图样式 id，决定往右还是往下
 * @param {number} [gap]        树间留缝，默认和排版一致（120）
 * @returns {{moved:number, dx:number, dy:number}} 没有新树时 moved=0、dx/dy=0
 */
export function placeNewTrees(existingCards, newCards, newEdges, layoutStyle, gap = TREE_GAP) {
  const fresh = Array.isArray(newCards) ? newCards : []
  if (!fresh.length) return { moved: 0, dx: 0, dy: 0 }
  const old = Array.isArray(existingCards) ? existingCards : []
  const byId = new Map()
  for (const card of old) byId.set(card.id, card)
  for (const card of fresh) byId.set(card.id, card)

  const children = new Map()
  const hasParent = new Set()
  for (const edge of Array.isArray(newEdges) ? newEdges : []) {
    if (!isParentEdge(edge)) continue
    hasParent.add(edge.to)
    if (!children.has(edge.from)) children.set(edge.from, [])
    children.get(edge.from).push(edge.to)
  }

  // 只有「新卡里没有父卡」的才是新树的根；并进旧树（attachTo）的新卡有父卡，不动它们
  const roots = fresh.filter((card) => !hasParent.has(card.id))
  if (!roots.length) return { moved: 0, dx: 0, dy: 0 }

  const idsOfTree = (rootId) => {
    const ids = []
    const stack = [rootId]
    const seen = new Set()
    while (stack.length) {
      const id = stack.pop()
      if (seen.has(id)) continue
      seen.add(id)
      if (byId.has(id)) ids.push(id)
      for (const kid of children.get(id) || []) stack.push(kid)
    }
    return ids
  }

  let region = boxOf(old.map((card) => card.id), byId)
  const down = String(layoutStyle || '') === 'down'
  let moved = 0
  let totalDx = 0
  let totalDy = 0

  for (const root of roots) {
    const ids = idsOfTree(root.id)
    const box = boxOf(ids, byId)
    if (!box) continue
    if (!region) {
      region = { ...box }
      continue
    }
    // 往右：右边缘贴住已有区域右侧 + 缝，上边缘对齐；往下：下边缘贴住底部 + 缝，左边缘对齐
    const shiftX = down ? region.x0 - box.x0 : region.x1 + gap - box.x0
    const shiftY = down ? region.y1 + gap - box.y0 : region.y0 - box.y0
    if (shiftX || shiftY) {
      for (const id of ids) {
        const card = byId.get(id)
        if (!card) continue
        card.x = Math.round(Number(card.x) + shiftX)
        card.y = Math.round(Number(card.y) + shiftY)
      }
      moved += 1
      totalDx += shiftX
      totalDy += shiftY
    }
    const movedBox = { x0: box.x0 + shiftX, y0: box.y0 + shiftY, x1: box.x1 + shiftX, y1: box.y1 + shiftY }
    region = {
      x0: Math.min(region.x0, movedBox.x0),
      y0: Math.min(region.y0, movedBox.y0),
      x1: Math.max(region.x1, movedBox.x1),
      y1: Math.max(region.y1, movedBox.y1),
    }
  }

  return { moved, dx: totalDx, dy: totalDy }
}
