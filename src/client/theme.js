/** 画布外观：6 套预设 + 自动黑白字。 */

export const PRESETS = [
  {
    id: 'black-grid',
    name: '黑底网格',
    bg: '#0d0d0f',
    grid: '#232329',
    gridSize: 32,
    accent: '#7aa2ff',
    panel: '#14151a',
    heading: {
      1: { bg: '#182238', border: '#7aa2ff' },
      2: { bg: '#171c28', border: '#5b76c0' },
      3: { bg: '#161a24', border: '#46527a' },
    },
  },
  {
    id: 'warm-paper',
    name: '暖纸',
    bg: '#f6f1e7',
    grid: '#e2d8c5',
    gridSize: 32,
    accent: '#b5651d',
    panel: '#fffdf8',
    heading: {
      1: { bg: '#f3e3cb', border: '#c98b3f' },
      2: { bg: '#f7ecda', border: '#d8a468' },
      3: { bg: '#faf2e5', border: '#e0bc8e' },
    },
  },
  {
    id: 'deep-blue',
    name: '深空蓝',
    bg: '#0a1224',
    grid: '#182743',
    gridSize: 34,
    accent: '#4fc3f7',
    panel: '#101c33',
    heading: {
      1: { bg: '#12294a', border: '#4fc3f7' },
      2: { bg: '#102340', border: '#3a9bc7' },
      3: { bg: '#0e1d35', border: '#2f7498' },
    },
  },
  {
    id: 'graphite',
    name: '石墨灰',
    bg: '#1b1b1d',
    grid: '#2b2b2f',
    gridSize: 30,
    accent: '#c9d1d9',
    panel: '#232326',
    heading: {
      1: { bg: '#2c2c31', border: '#c9d1d9' },
      2: { bg: '#28282c', border: '#9aa1aa' },
      3: { bg: '#252529', border: '#767c85' },
    },
  },
  {
    id: 'light-grid',
    name: '白底浅格',
    bg: '#fbfbfd',
    grid: '#e7e8ee',
    gridSize: 32,
    accent: '#3b6fe0',
    panel: '#ffffff',
    heading: {
      1: { bg: '#e8efff', border: '#3b6fe0' },
      2: { bg: '#eef3ff', border: '#7d9bef' },
      3: { bg: '#f3f6ff', border: '#a9bcf5' },
    },
  },
  {
    id: 'contrast',
    name: '高对比',
    bg: '#000000',
    grid: '#1e1e1e',
    gridSize: 36,
    accent: '#ffd166',
    panel: '#0a0a0a',
    heading: {
      1: { bg: '#241d00', border: '#ffd166' },
      2: { bg: '#1c1804', border: '#d9ae4a' },
      3: { bg: '#171305', border: '#a8863a' },
    },
  },
]

/**
 * 标签色。**键的顺序就是顶栏图例（LegendBar）的顺序**：五种类型在前、附加标记「易错」最后。
 */
export const TAG_COLORS = {
  概念: '#5b9dff',
  公式: '#b07cff',
  推导: '#39c6a0',
  例子: '#f0a83c',
  // 「题解」＝一道题的两张卡（题目 + 答案），跟「解答」支线同色，画布上配成一对
  题解: '#e46bb0',
  易错: '#f06565',
}

/**
 * 标签分两组：
 * - 类型（一张卡只能有一个，点新的就顶掉旧的，再点一次取消）；
 * - 最后一个「易错」是附加标记，独立开关，可以跟任一类型同时存在。
 * 顺序也是按钮里的显示顺序。按钮尺寸由 TagPicker 统一给，加标签不许改那颗按钮的大小。
 */
export const TAG_SINGLE = ['概念', '公式', '推导', '例子', '题解']
export const TAG_EXTRA = '易错'

export function presetById(id) {
  return PRESETS.find((p) => p.id === id) || PRESETS[0]
}

export function themeFromPreset(id) {
  const p = presetById(id)
  return {
    preset: p.id,
    bg: p.bg,
    grid: p.grid,
    gridSize: p.gridSize,
    gridVisible: true,
    accent: p.accent,
    panel: p.panel,
    heading: JSON.parse(JSON.stringify(p.heading)),
  }
}

export function mix(a, b, t) {
  const pa = parseHex(a)
  const pb = parseHex(b)
  const c = pa.map((v, i) => Math.round(v + (pb[i] - v) * t))
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('')
}

function parseHex(hex) {
  const s = String(hex || '#000').replace('#', '')
  const full = s.length === 3 ? s.split('').map((c) => c + c).join('') : s
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) || 0)
}

export function luminance(hex) {
  const [r, g, b] = parseHex(hex).map((v) => {
    const x = v / 255
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** 背景亮就用深色字，暗就用浅色字。 */
export function readable(bg) {
  return luminance(bg) > 0.45 ? '#15171c' : '#eef0f6'
}

/**
 * 原生控件（<select> 下拉浮层）的配色。
 * option 列表是系统画的，光给 select 设 background 不够：浮层会回落到白底，
 * 而文字如果继承成浅色就成了白底白字。这里显式给出浮层的底/字/明暗方案。
 */
export function nativeSurface(bg) {
  const dark = luminance(bg || '#000') <= 0.45
  return {
    bg: bg || (dark ? '#14151a' : '#ffffff'),
    fg: dark ? '#eef0f6' : '#15171c',
    scheme: dark ? 'dark' : 'light',
  }
}

export function headingColors(theme, level) {
  const n = Math.min(6, Math.max(1, Number(level) || 1))
  const table = theme?.heading || {}
  const direct = table[n]
  if (direct && direct.bg) return direct
  const base = table[3] || table[2] || table[1] || { bg: mix(theme.bg, '#888888', 0.16), border: theme.accent }
  const t = (n - 3) * 0.16
  return { bg: mix(base.bg, theme.bg, t), border: mix(base.border, theme.bg, t) }
}

/** 旧版标签色条（现在卡片用左缘圆点，保留给导出/别处复用）。 */
export function tagStripe(tags) {
  const list = (tags || []).filter((t) => TAG_COLORS[t])
  if (!list.length) return null
  // 多个标签平分这条细色条（原来每段都是 0–100%，实际只显示最后一个颜色）
  const stops = list.map((t, i) => {
    const from = ((i / list.length) * 100).toFixed(1)
    const to = (((i + 1) / list.length) * 100).toFixed(1)
    return TAG_COLORS[t] + ' ' + from + '% ' + to + '%'
  })
  return 'linear-gradient(180deg,' + stops.join(',') + ')'
}

