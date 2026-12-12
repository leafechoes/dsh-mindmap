/**
 * 公式的「形状」表：点开一颗公式时，尽量把它拆成几个中文标签的输入框，
 * 让用户**不用写 LaTeX** 就能改（积分填上下限、求和填起止、对数填底数……）。
 *
 * 认不出来就返回 null，界面上退回「直接写写法」那一档。
 *
 * 约束：一格要么是单个字符（a、0、n），要么是一层花括号（{i=1}）。
 *       里面再套花括号（例如 {x^{2}}）就认不出来——那种本来也该走高级写法。
 *       `\int_a^b` 和 `\int_{a}^{b}` 两种写法都认。
 */

const SLOT = '(\\{[^{}]*\\}|[A-Za-z0-9+-])' // 花括号一格，或单个字符
const unwrap = (value) => String(value || '').replace(/^\{([\s\S]*)\}$/, '$1')
const trim = (value) => String(value || '').trim()

/** 上下限：两格都填给 `_{lo}^{hi}`，只填一边就给那一边，都没填就不加。 */
function limits(lo, hi) {
  const a = trim(lo)
  const b = trim(hi)
  if (a && b) return '_{' + a + '}^{' + b + '}'
  if (a) return '_{' + a + '}'
  if (b) return '^{' + b + '}'
  return ''
}

const FORMS = [
  // 光秃秃的大运算符：本来就该让人补上下限（点了求和却没地方填，比给一串 markdown 更糟）
  {
    id: 'plain-integral',
    title: '积分 · 可以补上下限',
    match: /^\\(int|iint|iiint|oint)$/,
    fields: [
      { key: 'lo', label: '下限' },
      { key: 'hi', label: '上限' },
      { key: 'body', label: '被积式' },
    ],
    values: (m) => ({ op: m[1], lo: '', hi: '', body: '' }),
    build: (v) => '\\' + v.op + limits(v.lo, v.hi) + trim(v.body),
  },
  {
    id: 'plain-series',
    title: '求和 / 连乘 · 可以补起止',
    match: /^\\(sum|prod|coprod)$/,
    fields: [
      { key: 'from', label: '从' },
      { key: 'to', label: '到' },
      { key: 'body', label: '通项' },
    ],
    values: (m) => ({ op: m[1], from: '', to: '', body: '' }),
    build: (v) => '\\' + v.op + limits(v.from, v.to) + trim(v.body),
  },
  {
    id: 'plain-limit',
    title: '极限 · 可以补趋近于',
    match: /^\\lim$/,
    fields: [
      { key: 'v', label: '变量' },
      { key: 'a', label: '趋近于' },
      { key: 'body', label: '后面的式子' },
    ],
    values: () => ({ v: '', a: '', body: '' }),
    build: (v) => {
      const hasLimits = trim(v.v) || trim(v.a)
      const head = hasLimits ? '\\lim_{' + (trim(v.v) || 'x') + ' \\to ' + (trim(v.a) || '0') + '}' : '\\lim'
      return head + trim(v.body)
    },
  },
  {
    id: 'integral',
    title: '积分',
    match: /^\\int_(\{[^{}]*\}|[A-Za-z0-9+-])\^(\{[^{}]*\}|[A-Za-z0-9+-])([\s\S]*)$/,
    fields: [
      { key: 'lo', label: '下限' },
      { key: 'hi', label: '上限' },
      { key: 'body', label: '被积式' },
    ],
    values: (m) => ({ lo: unwrap(m[1]), hi: unwrap(m[2]), body: m[3] }),
    build: (v) => '\\int_{' + v.lo + '}^{' + v.hi + '}' + (v.body || ''),
  },
  {
    id: 'series',
    title: '求和 / 连乘',
    match: /^\\(sum|prod)_(\{[^{}]*\}|[A-Za-z0-9+-])\^(\{[^{}]*\}|[A-Za-z0-9+-])([\s\S]*)$/,
    fields: [
      { key: 'from', label: '从' },
      { key: 'to', label: '到' },
      { key: 'body', label: '通项' },
    ],
    values: (m) => ({ op: m[1], from: unwrap(m[2]), to: unwrap(m[3]), body: m[4] }),
    build: (v) => '\\' + v.op + '_{' + v.from + '}^{' + v.to + '}' + (v.body || ''),
  },
  {
    id: 'limit',
    title: '极限',
    // 允许尾部还挂一串（\lim_{x\to 0} \frac{\sin x}{x}）
    match: /^\\lim_\{([^{}]*?)\\to\s*([^{}]*?)\}([\s\S]*)$/,
    fields: [
      { key: 'v', label: '变量' },
      { key: 'a', label: '趋近于' },
      { key: 'body', label: '后面的式子' },
    ],
    values: (m) => ({ v: m[1].trim(), a: m[2].trim(), body: m[3] }),
    build: (v) => '\\lim_{' + v.v + ' \\to ' + v.a + '}' + (v.body || ''),
  },
  {
    id: 'log',
    title: '对数',
    match: /^\\log_(\{[^{}]*\}|[A-Za-z0-9+-])\s*([\s\S]*)$/,
    fields: [
      { key: 'base', label: '底数' },
      { key: 'arg', label: '真数' },
    ],
    values: (m) => ({ base: unwrap(m[1]), arg: m[2] }),
    build: (v) => '\\log_{' + v.base + '} ' + (v.arg || ''),
  },
  {
    id: 'ln',
    title: '自然对数',
    match: /^\\ln\s*([^{}]*)$/,
    fields: [{ key: 'arg', label: '真数' }],
    values: (m) => ({ arg: m[1].trim() }),
    build: (v) => '\\ln ' + String(v.arg || ''),
  },
  {
    id: 'lg',
    title: '常用对数',
    match: /^\\lg\s*([^{}]*)$/,
    fields: [{ key: 'arg', label: '真数' }],
    values: (m) => ({ arg: m[1].trim() }),
    build: (v) => '\\lg ' + String(v.arg || ''),
  },
  {
    id: 'abs',
    title: '绝对值',
    match: /^\|([^{}|]*)\|$/,
    fields: [{ key: 'x', label: '里面的式子' }],
    values: (m) => ({ x: m[1] }),
    build: (v) => '|' + String(v.x || '') + '|',
  },
  {
    id: 'prime',
    title: '导数（撇号）',
    // y′ / y″ / y‴：撇号个数就是阶数，只让改「谁」
    match: /^([A-Za-z])('{1,4})$/,
    fields: [{ key: 'base', label: '谁的导数' }],
    values: (m) => ({ base: m[1], marks: m[2] }),
    build: (v) => String(v.base || 'y') + String(v.marks || "'"),
  },
  {
    id: 'nth-deriv',
    title: 'n 阶导（撇号）',
    // y⁽ⁿ⁾：阶数本身是可填的一格
    match: /^([A-Za-z])\^\{\(([^{}]*)\)\}$/,
    fields: [
      { key: 'base', label: '谁的导数' },
      { key: 'order', label: '阶数' },
    ],
    values: (m) => ({ base: m[1], order: m[2] }),
    build: (v) => String(v.base || 'y') + '^{(' + String(v.order || 'n') + ')}',
  },
  {
    id: 'cross',
    title: '向量叉乘',
    match: /^\\vec\{([^{}]*)\}\\times\\vec\{([^{}]*)\}$/,
    fields: [
      { key: 'a', label: '第一个向量' },
      { key: 'b', label: '第二个向量' },
    ],
    values: (m) => ({ a: m[1], b: m[2] }),
    build: (v) => '\\vec{' + (v.a || 'a') + '}\\times\\vec{' + (v.b || 'b') + '}',
  },
  {
    id: 'arc',
    title: '圆弧',
    match: /^\\overset\{\\frown\}\{([^{}]*)\}$/,
    fields: [{ key: 'x', label: '两端点' }],
    values: (m) => ({ x: m[1] }),
    build: (v) => '\\overset{\\frown}{' + String(v.x || '') + '}',
  },
  {
    id: 'accent',
    // 一个形状管住全部「在字符上方/下方加东西」的记号：向量、上划线、均值、估计、各种点
    title: (v) =>
      ({
        vec: '向量',
        overrightarrow: '向量',
        hat: '单位向量／估计',
        bar: '均值',
        tilde: '估计',
        dot: '一阶导点',
        ddot: '二阶导点',
        overline: '上划线／线段',
        underline: '下划线',
      })[v.cmd] || '记号',
    match: /^\\(vec|overrightarrow|hat|bar|tilde|dot|ddot|overline|underline)\{([^{}]*)\}$/,
    fields: [{ key: 'x', label: '内容' }],
    values: (m) => ({ cmd: m[1], x: m[2] }),
    build: (v) => '\\' + v.cmd + '{' + String(v.x || '') + '}',
  },
  {
    id: 'frac',
    title: (v) => {
      const num = String(v.num || '')
      const den = String(v.den || '')
      if (num === 'd' && den === 'dx') return '导数 d/dx'
      if (/^d\^\{?[0-9n]\}?y$/.test(num) && /^dx\^\{?[0-9n]\}?$/.test(den)) return '高阶导数'
      if (num.includes('\\Delta') && den.includes('\\Delta')) return '变化率'
      return '分式'
    },
    match: /^\\frac\{([^{}]*)\}\{([^{}]*)\}$/,
    fields: [
      { key: 'num', label: '分子' },
      { key: 'den', label: '分母' },
    ],
    values: (m) => ({ num: m[1], den: m[2] }),
    build: (v) => '\\frac{' + v.num + '}{' + v.den + '}',
  },
  {
    id: 'rootn',
    title: 'n 次根',
    match: /^\\sqrt\[([^\]]*)\]\{([^{}]*)\}$/,
    fields: [
      { key: 'n', label: '次数' },
      { key: 'x', label: '被开方数' },
    ],
    values: (m) => ({ n: m[1], x: m[2] }),
    build: (v) => '\\sqrt[' + v.n + ']{' + v.x + '}',
  },
  {
    id: 'root',
    title: '根号',
    match: /^\\sqrt\{([^{}]*)\}$/,
    fields: [{ key: 'x', label: '被开方数' }],
    values: (m) => ({ x: m[1] }),
    build: (v) => '\\sqrt{' + v.x + '}',
  },
  {
    id: 'binom',
    title: '组合数',
    match: /^\\binom\{([^{}]*)\}\{([^{}]*)\}$/,
    fields: [
      { key: 'n', label: '总数' },
      { key: 'k', label: '取几个' },
    ],
    values: (m) => ({ n: m[1], k: m[2] }),
    build: (v) => '\\binom{' + v.n + '}{' + v.k + '}',
  },
  {
    id: 'ion',
    title: '离子',
    // mhchem 里放不进 \textcolor：面板预览时整颗染蓝
    wrapAll: true,
    match: /^\\ce\{([A-Za-z0-9()]+)\^?([0-9]*)([+-])\}$/,
    fields: [
      { key: 'el', label: '元素' },
      { key: 'charge', label: '电荷' },
    ],
    // 电子 \ce{e-} 别当成「可填电荷的离子」
    values: (m) => (m[1] === 'e' ? null : { el: m[1], charge: m[2] + m[3] }),
    build: (v) => '\\ce{' + v.el + '^' + v.charge + '}',
  },
  {
    id: 'ion-out',
    title: '离子',
    // 通用写法：\ce{M}^{n+}（元素进 \ce，电荷在外面当上标）
    wrapAll: true,
    match: /^\\ce\{([A-Za-z0-9()]+)\}\^\{([^{}]*)\}$/,
    fields: [
      { key: 'el', label: '元素' },
      { key: 'charge', label: '电荷' },
    ],
    values: (m) => (m[1] === 'e' ? null : { el: m[1], charge: m[2] }),
    build: (v) => '\\ce{' + v.el + '}^{' + v.charge + '}',
  },
  {
    id: 'isotope',
    title: '同位素',
    match: /^\^\{([^{}]*)\}_\{([^{}]*)\}\\mathrm\{([^{}]*)\}$/,
    fields: [
      { key: 'a', label: '质量数' },
      { key: 'z', label: '质子数' },
      { key: 'el', label: '元素' },
    ],
    values: (m) => ({ a: m[1], z: m[2], el: m[3] }),
    build: (v) => '^{' + v.a + '}_{' + v.z + '}\\mathrm{' + v.el + '}',
  },
  {
    id: 'valence',
    title: '化合价',
    match: /^\\overset\{([^{}]*)\}\{\\mathrm\{([^{}]*)\}\}$/,
    fields: [
      { key: 'price', label: '价数' },
      { key: 'el', label: '元素' },
    ],
    values: (m) => ({ price: m[1], el: m[2] }),
    build: (v) => '\\overset{' + v.price + '}{\\mathrm{' + v.el + '}}',
  },
  {
    id: 'power',
    title: '指数',
    match: /^([A-Za-z0-9])\^\{([^{}]*)\}$/,
    fields: [
      { key: 'base', label: '底数' },
      { key: 'exp', label: '指数' },
    ],
    values: (m) => ({ base: m[1], exp: m[2] }),
    build: (v) => v.base + '^{' + v.exp + '}',
  },
  {
    id: 'subscript',
    title: '下标',
    match: /^([A-Za-z0-9])_\{([^{}]*)\}$/,
    fields: [
      { key: 'base', label: '主体' },
      { key: 'sub', label: '下标' },
    ],
    values: (m) => ({ base: m[1], sub: m[2] }),
    build: (v) => v.base + '_{' + v.sub + '}',
  },
]

/**
 * 按顺序试每种形状，命中就返回 `{ form, values }`；都不像就返回 null。
 * 顺序有讲究：`\sqrt[n]{x}` 要排在 `\sqrt{x}` 前面，`\log_{a} x` 要排在 `x^{n}` 前面。
 */
export function matchFormula(tex) {
  const text = String(tex || '').trim()
  if (!text) return null
  for (const form of FORMS) {
    const m = text.match(form.match)
    if (m) {
      try {
        const values = form.values(m)
        // values 返回 null = 这个形状看着像但不该给表单（例如电子 \ce{e-} 不是可填电荷的离子）
        if (values) return { form, values }
      } catch (error) {
        /* 形状对上了但取值失败：当成认不出来，退回高级写法 */
      }
    }
  }
  return null
}

/** 表单标题：有的形状按内容换名字（同一个「上方加记号」形状里，vec 叫向量、bar 叫均值）。 */
export function formTitle(form, values) {
  if (!form) return ''
  return typeof form.title === 'function' ? String(form.title(values || {}) || '') : String(form.title || '')
}

/** 按形状把几格内容拼回一条公式。 */
export function buildFormula(form, values) {
  if (!form) return ''
  return form.build(values || {})
}

/* ------------------------------------------------------------------ 面板用预览 */

// 可填的格子染成这个蓝（和面板选中态同一个色系），空位画成 □
const SLOT_COLOR = '#8fb4ff'

/**
 * 符号面板里画图标时用：把「能改的几格」染蓝，空的画成蓝 □。
 *
 * 这是照 MathType / Word 公式的「模板 + 占位符」做的：它们用虚线框图表示可填位置，
 * 我们这里没有虚线框，用「蓝字 + □」表达同一件事——而且**保留原来的内容**，
 * 所以 `\frac{a}{b}`、`\frac{d}{dx}`、`\frac{\Delta y}{\Delta x}` 不会变成三个一模一样的空分式。
 *
 * 返回的是只给面板看的写法，插进卡片里的永远是 item.latex 原文。
 */
export function previewTex(tex) {
  const matched = matchFormula(tex)
  if (!matched) return tex
  const form = matched.form
  // mhchem 里塞不进 \textcolor，整颗染蓝（化学离子就靠这个）
  if (form.wrapAll) return '\\textcolor{' + SLOT_COLOR + '}{' + form.build(matched.values) + '}'
  const values = Object.assign({}, matched.values)
  for (const field of form.fields) {
    const raw = String(values[field.key] == null ? '' : values[field.key]).trim()
    // 没填的「选填格」留空：光秃秃的运算符只把上下限画成 □（提示能补），
    // 通项 / 后面的式子不画——否则按钮上吊着一个方框，看着像没画完。
    if (!raw && (field.key === 'body' || !form.id.startsWith('plain-'))) {
      values[field.key] = ''
      continue
    }
    values[field.key] = '\\textcolor{' + SLOT_COLOR + '}{' + (raw || '\\square') + '}'
  }
  return form.build(values)
}
