/**
 * 符号库：按「符号类别」分组，按钮正面直接画符号（KaTeX），名称只放在 tooltip 里。
 *
 * 设计约定（2026-12-12 重做，别再退回按学科分组）：
 *  1. 按**符号是什么**分组（字母 / 运算 / 关系 / 箭头 / 集合与逻辑 / 分析与极限 / 几何与标注 / 单位与常数 / 化学），
 *     不按学科分。学科天然重复：物理、统计、电子工程都要 α、∂、∑、≤，按学科分必然一个符号出现好几次。
 *  2. **一个符号在整库里只出现一次**（跨组也不许重复）；名字也全局唯一，避免同一个符号在不同组叫两个名。
 *  3. 只收**键盘打不出来、或者每次都要查写法**的符号与记号；
 *     整条公式（库仑定律、光合作用、ROE、GFR…）不进符号库——那是正文内容，交给文字和 AI。
 *     键盘上直接有的 + - = < > ( ) 也不收，收进来只是占格子。
 *  4. 结构只留「默认写法本身就是常用写法」的少数几个（∑ 从 i=1 到 n、∫ 从 a 到 b、d/dx、∂f/∂x）；
 *     分式 / 根号 / 矩阵这种要换内容的骨架不收——插入后是静态公式原子，改不了，等于给用户一个假的模板。
 *  5. `latex` 是不带 $ 的公式体；`wide` 表示结构较长，占两格。
 *     配色 / 渲染 / 搜索 / 「最近」由 Canvas 里的 SymbolPalette 负责，这里只有数据。
 *
 * 断言见 tools/test-symbols.mjs（逐条 KaTeX 渲染 + 全局去重 + 长度上限 + 无汉字）。
 */

const g = (name, latex, wide = false) => ({ name, latex, wide })

export const SYMBOL_GROUPS = [
  {
    id: 'greek',
    name: '希腊字母',
    items: [
      g('阿尔法 alpha', '\\alpha'), g('贝塔 beta', '\\beta'), g('伽马 gamma', '\\gamma'),
      g('德尔塔 delta', '\\delta'), g('艾普西龙 epsilon', '\\epsilon'), g('泽塔 zeta', '\\zeta'),
      g('伊塔 eta', '\\eta'), g('西塔 theta', '\\theta'), g('约塔 iota', '\\iota'),
      g('卡帕 kappa', '\\kappa'), g('拉姆达 lambda', '\\lambda'), g('缪 mu', '\\mu'),
      g('纽 nu', '\\nu'), g('克西 xi', '\\xi'), g('派 pi', '\\pi'),
      g('柔 rho', '\\rho'), g('西格玛 sigma', '\\sigma'), g('陶 tau', '\\tau'),
      g('宇普西龙 upsilon', '\\upsilon'), g('斐 phi', '\\phi'), g('卡伊 chi', '\\chi'),
      g('普西 psi', '\\psi'), g('欧米伽 omega', '\\omega'),
      g('艾普西龙变体 varepsilon', '\\varepsilon'), g('西塔变体 vartheta', '\\vartheta'),
      g('斐变体 varphi', '\\varphi'),
      g('大写伽马 Gamma', '\\Gamma'), g('大写德尔塔 Delta', '\\Delta'), g('大写西塔 Theta', '\\Theta'),
      g('大写拉姆达 Lambda', '\\Lambda'), g('大写克西 Xi', '\\Xi'), g('大写派 Pi', '\\Pi'),
      g('大写西格玛 Sigma', '\\Sigma'), g('大写宇普西龙 Upsilon', '\\Upsilon'),
      g('大写斐 Phi', '\\Phi'), g('大写普西 Psi', '\\Psi'), g('大写欧米伽 Omega', '\\Omega'),
    ],
  },
  {
    id: 'operator',
    name: '运算',
    items: [
      g('正负号 ±', '\\pm'), g('负正号 ∓', '\\mp'), g('乘号 ×', '\\times'), g('除号 ÷', '\\div'),
      g('点乘 ·', '\\cdot'), g('复合 ∘', '\\circ'), g('星运算 ∗', '\\ast'), g('星号 ⋆', '\\star'),
      g('圆点 ∙', '\\bullet'),
      g('直和／异或 ⊕', '\\oplus'), g('圈减 ⊖', '\\ominus'), g('张量积 ⊗', '\\otimes'),
      g('圈乘 ⊙', '\\odot'), g('圈除 ⊘', '\\oslash'), g('大直和 ⨁', '\\bigoplus'),
      g('大张量积 ⨂', '\\bigotimes'),
    ],
  },
  {
    id: 'relation',
    name: '关系',
    items: [
      g('不等于 ≠', '\\ne'), g('约等于 ≈', '\\approx'), g('全等 ≅', '\\cong'), g('恒等／同余 ≡', '\\equiv'),
      g('相似 ∼', '\\sim'), g('渐近同构 ≃', '\\simeq'), g('近似相等 ≐', '\\doteq'), g('定义为 ≜', '\\triangleq'),
      g('正比 ∝', '\\propto'), g('远小于 ≪', '\\ll'), g('远大于 ≫', '\\gg'),
      g('小于等于 ≤', '\\le'), g('大于等于 ≥', '\\ge'), g('不小于 ≮', '\\nless'), g('不大于 ≯', '\\ngtr'),
      g('不小于等于 ≰', '\\nleq'), g('不大于等于 ≱', '\\ngeq'),
      g('小于渐近 ≲', '\\lesssim'), g('大于渐近 ≳', '\\gtrsim'),
      g('先于 ≺', '\\prec'), g('后于 ≻', '\\succ'), g('先于等于 ⪯', '\\preceq'), g('后于等于 ⪰', '\\succeq'),
      g('垂直 ⊥', '\\perp'), g('平行 ∥', '\\parallel'), g('不平行 ∦', '\\nparallel'),
      g('整除 ∣', '\\mid'), g('不整除 ∤', '\\nmid'),
    ],
  },
  {
    id: 'arrow',
    name: '箭头',
    items: [
      g('右箭头 →', '\\to'), g('左箭头 ←', '\\leftarrow'), g('双向箭头 ↔', '\\leftrightarrow'),
      g('推出 ⇒', '\\Rightarrow'), g('反推 ⇐', '\\Leftarrow'), g('等价 ⇔', '\\Leftrightarrow'),
      g('长右箭头 ⟶', '\\longrightarrow'), g('长推出 ⟹', '\\Longrightarrow'),
      g('长等价 ⟺', '\\Longleftrightarrow'),
      g('映射到 ↦', '\\mapsto'), g('嵌入 ↪', '\\hookrightarrow'),
      g('上升 ↑', '\\uparrow'), g('下降 ↓', '\\downarrow'), g('上下 ↕', '\\updownarrow'),
      g('双线上升 ⇑', '\\Uparrow'), g('双线下降 ⇓', '\\Downarrow'), g('双线上下 ⇕', '\\Updownarrow'),
      g('右上 ↗', '\\nearrow'), g('右下 ↘', '\\searrow'), g('左下 ↙', '\\swarrow'), g('左上 ↖', '\\nwarrow'),
      // 可逆 ⇌ 不放在这里：化学组的「可逆反应 \ce{<=>}」就是同一个记号，放两处等于又制造重复
    ],
  },
  {
    id: 'setlogic',
    name: '集合与逻辑',
    items: [
      g('属于 ∈', '\\in'), g('不属于 ∉', '\\notin'), g('包含元素 ∋', '\\ni'), g('不含该元素 ∌', '\\not\\ni'),
      g('真包含于 ⊂', '\\subset'), g('真包含 ⊃', '\\supset'), g('包含于 ⊆', '\\subseteq'), g('包含 ⊇', '\\supseteq'),
      g('真包含于（不等）⊊', '\\subsetneq'), g('真包含（不等）⊋', '\\supsetneq'),
      g('不包含于 ⊄', '\\nsubseteq'), g('不包含 ⊅', '\\nsupseteq'),
      g('并集 ∪', '\\cup'), g('交集 ∩', '\\cap'), g('大并集 ⋃', '\\bigcup'), g('大交集 ⋂', '\\bigcap'),
      g('差集 ∖', '\\setminus'), g('空集 ∅', '\\varnothing'),
      g('自然数集 ℕ', '\\mathbb{N}'), g('整数集 ℤ', '\\mathbb{Z}'), g('有理数集 ℚ', '\\mathbb{Q}'),
      g('实数集 ℝ', '\\mathbb{R}'), g('复数集 ℂ', '\\mathbb{C}'), g('阿列夫数 ℵ', '\\aleph'),
      g('任意 ∀', '\\forall'), g('存在 ∃', '\\exists'), g('不存在 ∄', '\\nexists'),
      g('非 ¬', '\\neg'), g('且 ∧', '\\land'), g('或 ∨', '\\lor'),
      g('所以 ∴', '\\therefore'), g('因为 ∵', '\\because'),
      g('可证明 ⊢', '\\vdash'), g('蕴含 ⊨', '\\models'), g('恒真 ⊤', '\\top'),
    ],
  },
  {
    id: 'analysis',
    name: '分析与极限',
    items: [
      g('偏导 ∂', '\\partial'), g('梯度算子 ∇', '\\nabla'), g('无穷 ∞', '\\infty'),
      g('求和 ∑', '\\sum'), g('连乘 ∏', '\\prod'), g('余积 ∐', '\\coprod'),
      g('积分 ∫', '\\int'), g('二重积分 ∬', '\\iint'), g('三重积分 ∭', '\\iiint'), g('环路积分 ∮', '\\oint'),
      g('一阶导 y′', "y'"), g('二阶导 y″', "y''"), g('三阶导 y‴', "y'''"), g('n 阶导 y⁽ⁿ⁾', 'y^{(n)}'),
      g('手写 l ℓ', '\\ell'), g('微分算子 d', '\\mathrm{d}'),
      g('极限 lim', '\\lim_{x \\to 0}', true), g('趋于无穷 lim', '\\lim_{n \\to \\infty}', true),
      g('导数 d/dx', '\\frac{d}{dx}', true), g('二阶导 d²y/dx²', '\\frac{d^2y}{dx^2}', true),
      g('三阶导 d³y/dx³', '\\frac{d^3y}{dx^3}', true), g('n 阶导 dⁿy/dxⁿ', '\\frac{d^ny}{dx^n}', true),
      g('偏导式 ∂f/∂x', '\\frac{\\partial f}{\\partial x}', true),
      g('定积分 ∫a→b', '\\int_a^b f(x)\\,dx', true),
      g('带限求和 ∑', '\\sum_{i=1}^{n}', true), g('带限连乘 ∏', '\\prod_{i=1}^{n}', true),
      g('变化率 Δy/Δx', '\\frac{\\Delta y}{\\Delta x}', true),
    ],
  },
  {
    id: 'struct',
    name: '函数与结构',
    items: [
      g('分式 a/b', '\\frac{a}{b}', true), g('根号 √x', '\\sqrt{x}'), g('n 次根', '\\sqrt[n]{x}', true),
      g('上标 xⁿ', 'x^{n}'), g('下标 xₙ', 'x_{n}'), g('绝对值 |x|', '|x|'),
      g('自然指数 eˣ', 'e^{x}'), g('幂 aⁿ', 'a^{n}'),
      g('自然对数 ln x', '\\ln x'), g('常用对数 lg x', '\\lg x'),
      g('以 a 为底对数', '\\log_{a} x', true), g('以 2 为底对数', '\\log_{2} n', true),
      g('组合数 C(n,k)', '\\binom{n}{k}', true),
    ],
  },
  {
    id: 'notation',
    name: '几何与标注',
    items: [
      g('角 ∠', '\\angle'), g('三角形 △', '\\triangle'), g('方框 □', '\\square'), g('菱形 ◇', '\\Diamond'),
      g('圆 ○', '\\bigcirc'), g('度 °', '^{\\circ}'), g('圆弧 ⌒AB', '\\overset{\\frown}{AB}', true),
      g('尖括号左 ⟨', '\\langle'), g('尖括号右 ⟩', '\\rangle'),
      g('向下取整左 ⌊', '\\lfloor'), g('向下取整右 ⌋', '\\rfloor'),
      g('向上取整左 ⌈', '\\lceil'), g('向上取整右 ⌉', '\\rceil'),
      g('线段 AB', '\\overline{AB}', true), g('下划线 x', '\\underline{x}'),
      g('向量 v', '\\vec{v}'), g('向量 AB', '\\overrightarrow{AB}', true), g('向量叉乘 a×b', '\\vec{a}\\times\\vec{b}', true),
      g('单位向量／估计 n', '\\hat{n}'), g('均值 x', '\\bar{x}'), g('估计 x', '\\tilde{x}'),
      g('一阶导点 x', '\\dot{x}'), g('二阶导点 x', '\\ddot{x}'),
      g('省略号（中）', '\\cdots'), g('省略号（基）', '\\ldots'), g('竖省略号', '\\vdots'), g('斜省略号', '\\ddots'),
      g('剑标 †', '\\dagger'), g('双剑标 ‡', '\\ddagger'), g('对勾 ✓', '\\checkmark'),
    ],
  },
  {
    id: 'unit',
    name: '单位与常数',
    items: [
      g('牛顿 N', '\\mathrm{N}'), g('焦耳 J', '\\mathrm{J}'), g('瓦特 W', '\\mathrm{W}'),
      g('帕斯卡 Pa', '\\mathrm{Pa}'), g('赫兹 Hz', '\\mathrm{Hz}'), g('电子伏 eV', '\\mathrm{eV}'),
      g('摩尔 mol', '\\mathrm{mol}'), g('开尔文 K', '\\mathrm{K}'), g('欧姆 Ω', '\\mathrm{\\Omega}'),
      g('伏特 V', '\\mathrm{V}'), g('安培 A', '\\mathrm{A}'), g('库仑 C', '\\mathrm{C}'),
      g('法拉 F', '\\mathrm{F}'), g('特斯拉 T', '\\mathrm{T}'), g('韦伯 Wb', '\\mathrm{Wb}'),
      g('亨利 H', '\\mathrm{H}'), g('西门子 S', '\\mathrm{S}'),
      g('摄氏度 ℃', '^\\circ\\mathrm{C}'), g('米每秒 m/s', '\\mathrm{m/s}', true),
      g('米每二次方秒 m/s²', '\\mathrm{m/s^2}', true), g('千克每立方米 kg/m³', '\\mathrm{kg/m^3}', true),
      g('摩尔每升 mol/L', '\\mathrm{mol/L}', true),
      g('约化普朗克常数 ℏ', '\\hbar'), g('玻尔兹曼常数 k_B', 'k_{\\mathrm{B}}'),
      g('阿伏伽德罗常数 N_A', 'N_{\\mathrm{A}}'),
      g('真空介电常数 ε₀', '\\varepsilon_0'), g('真空磁导率 μ₀', '\\mu_0'),
    ],
  },
  {
    id: 'chem',
    name: '化学',
    items: [
      // 反应与条件
      g('反应箭头 →', '\\ce{->}', true), g('可逆反应 ⇌', '\\ce{<=>}', true), g('共振 ↔', '\\ce{<->}', true),
      g('加热', '\\ce{->[\\Delta]}', true), g('催化', '\\ce{->[cat.]}', true),
      // 粒子与价态：一律给通用写法（Mⁿ⁺ / Xⁿ⁻ / X），不写死某个具体离子，免得用户以为库里只有那一个
      g('正离子 Mⁿ⁺', '\\ce{M}^{n+}', true), g('负离子 Xⁿ⁻', '\\ce{X}^{n-}', true),
      g('电子 e⁻', '\\ce{e-}', true),
      g('化合价', '\\overset{+3}{\\mathrm{X}}', true), g('同位素', '^{A}_{Z}\\mathrm{X}', true),
      // 状态标注
      g('固态 (s)', '(\\mathrm{s})', true), g('液态 (l)', '(\\mathrm{l})', true),
      g('气态 (g)', '(\\mathrm{g})', true), g('水溶液 (aq)', '(\\mathrm{aq})', true),
      // 平衡与常数
      g('酸碱度 pH', '\\mathrm{pH}', true), g('碱度 pOH', '\\mathrm{pOH}', true),
      g('酸常数 Ka', 'K_{\\mathrm{a}}', true), g('碱常数 Kb', 'K_{\\mathrm{b}}', true),
      g('溶度积 Ksp', 'K_{\\mathrm{sp}}', true), g('水的离子积 Kw', 'K_{\\mathrm{w}}', true),
      // 热化学
      g('焓变 ΔH', '\\Delta H', true), g('熵变 ΔS', '\\Delta S', true), g('吉布斯能变 ΔG', '\\Delta G', true),
      // 有机官能团
      g('羟基 -OH', '\\ce{-OH}', true), g('羧基 -COOH', '\\ce{-COOH}', true),
      g('氨基 -NH₂', '\\ce{-NH2}', true), g('醛基 -CHO', '\\ce{-CHO}', true),
    ],
  },
]

/** 把一条符号变成可直接插入卡片的片段。 */
export function symbolSnippet(item) {
  return '$' + item.latex + '$'
}

/** 按名称/公式过滤（跨分组），返回 [{group, item}]。 */
export function searchSymbols(query) {
  const q = String(query || '').trim().toLowerCase()
  if (!q) return []
  const out = []
  for (const group of SYMBOL_GROUPS) {
    for (const item of group.items) {
      if (item.name.toLowerCase().includes(q) || item.latex.toLowerCase().includes(q)) out.push({ group, item })
    }
  }
  return out
}
