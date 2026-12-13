/**
 * 生成「欢迎」引导导图：手工定内容 + 3 张自动生成的示意图，排版走插件自己的 applyPlan。
 *
 * 用法：
 *   python tools/make-welcome-images.py      # 先画图（已生成可跳过）
 *   node tools/seed-welcome.mjs [origin]     # 会先删掉旧的「欢迎」，再建一张新的
 *
 * 注意：脚本会 **按标题** 删掉已经存在的「欢迎」导图（这是示例图，允许重建）；
 * 其它导图一律不碰。
 */
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { applyPlan, buildContext } from '../src/host/agent.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const IMG_DIR = join(ROOT, 'tools/welcome')
const ORIGIN = process.argv[2] || 'http://127.0.0.1:' + (process.env.DSH_PORT || '59084')
const API = ORIGIN + '/dsh-mindmap/api'
const H = { 'content-type': 'application/json', 'x-mindmap': '1' }

async function call(path, body) {
  const res = await fetch(API + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: H,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error((data && data.error) || 'HTTP ' + res.status)
  return data
}

const TITLE = '欢迎'
const ROOT_TEXT = '# 欢迎使用思维导图'

const images = []
for (const name of ['welcome-anatomy.png', 'welcome-card.png', 'welcome-modes.png']) {
  const buf = await readFile(join(IMG_DIR, name))
  images.push({ name, base64: buf.toString('base64') })
}

// 旧的示例图先清掉（只认标题「欢迎」）
const listed = await call('/maps')
for (const map of listed.maps || []) {
  if (map.title !== TITLE) continue
  await call('/map/delete', { id: map.id })
  await call('/map/purge', { id: map.id })
  console.log('removed old welcome:', map.id)
}

const created = await call('/map/create', { title: TITLE })
const id = created.id

// 图片先上传，拿相对路径
const uploaded = []
for (const img of images) {
  const res = await call('/asset', { id, name: img.name, data: img.base64 })
  uploaded.push({ rel: res.path, source: '示例图 · 自动生成', name: img.name })
}
const anatomy = uploaded[0]
const cardImg = uploaded[1]
const modesImg = uploaded[2]

const plan = {
  mode: 'merge',
  cards: [
    // 1 · 上手
    { key: 's1', text: '## 一分钟上手', level: 2 },
    { key: 's1a', parent: 's1', text: '**双击任何卡片**改字——这张也可以；标题卡用 `#` 开头，几个井号就是几级' },
    { key: 's1b', parent: 's1', text: '空白处**右键**新建卡片；按住右键拖动就是平移画布。拖动卡片，连线自己跟着走' },
    { key: 's1c', parent: 's1', text: '把鼠标移到卡片右边，拖 `+` 出来 = 拉子卡并连线' },
    {
      key: 's1d',
      parent: 's1',
      text: '编辑时拖卡片四边或四角改大小；**Shift + 拖角**等比缩放。固定大小的卡片放不下时，内容会自动缩小塞进来',
      tags: ['例子'],
    },

    // 2 · 卡片内容
    { key: 's2', text: '## 卡片里能写什么', level: 2 },
    { key: 's2a', parent: 's2', text: '正常打字，还认 **加粗**、*斜体*、~~删除线~~、`代码`、①②③ 分点', tags: ['概念'] },
    { key: 's2b', parent: 's2', text: '公式：$a^2+b^2=c^2$，也能独立成行\n$\\int_0^1 x^2\\,dx=\\frac{1}{3}$', tags: ['公式'] },
    { key: 's2c', parent: 's2', text: '化学式：$\\ce{2H2 + O2 -> 2H2O}$，`->` 自动变成反应箭头', tags: ['公式'] },
    { key: 's2d', parent: 's2', text: '标签在编辑卡片时点左侧那列按钮，卡片左缘会留一条色条；多个标签平分这条色条', tags: ['概念'] },
    {
      key: 's2e',
      parent: 's2',
      text: '**一张卡片的结构**：标题、正文、标签、折叠钮，各占一块\n\n![](' + cardImg.rel + ')',
      tags: ['例子'],
    },

    // 3 · 图片
    { key: 's3', text: '## 图片的三种放法', level: 2 },
    {
      key: 's3a',
      parent: 's3',
      figure: 1,
      figureCaption: '图解卡：图片 + 图注 + 来源',
      figureReason: '导图长什么样',
      text: '图解卡：图片 + 图注 + 来源',
      tags: ['例子'],
    },
    {
      key: 's3b',
      parent: 's3',
      text: '**行内图片**：正文里写 `![](assets/xxx.png)`，图就排在文字中间，适合配一段说明。拖图右下小点可单独缩放',
      tags: ['推导'],
    },
    {
      key: 's3c',
      parent: 's3',
      text: '**编辑时插图**：双击卡片 → 卡片右下角点「插图」选一张本地图片，图会插到光标处，卡片变成图解卡或行内图',
    },
    {
      key: 's3d',
      parent: 's3',
      text: '图片跟公式一样是「原子」：编辑时看到的是图本身，不是路径。右键「插入图片」也能加',
      tags: ['易错'],
    },

    // 4 · 学习工具
    { key: 's4', text: '## 学习工具', level: 2 },
    { key: 's4a', parent: 's4', text: '有子卡的卡片，尾巴上有个小圆钮：点一下收起整条分支，再点展开' },
    { key: 's4b', parent: 's4', text: '左下「自测」盖住正文让你回忆；只有「有疑问 / 已掌握」两种标记，疑问卡可以单独再过一遍', tags: ['推导'] },
    { key: 's4c', parent: 's4', text: '右键卡片 → 路径 → 脉络：沿主干向上走到这张卡；推导这一轮只留入口' },
    {
      key: 's4d',
      parent: 's4',
      text: '**三档模式**：概览只看骨架，细读多一层，推导全部展开\n\n![](' + modesImg.rel + ')',
      tags: ['例子'],
    },

    // 5 · 材料与 Agent
    { key: 's5', text: '## 材料 → 导图 → Agent', level: 2 },
    { key: 's5a', parent: 's5', text: '右上角「**材料**」收 md / Word / PPT / PDF / 图片（视频暂不支持，下一版再做）', tags: ['推导'] },
    { key: 's5b', parent: 's5', text: '点「生成导图」：它读材料、出结构，直接把卡片和连线落到画布上' },
    { key: 's5c', parent: 's5', text: '「**AI 对话**」里能直接让它改图：「把第三节拆细」「给这张补个例子」' },

    // 6 · 试试
    { key: 's6', text: '## 现在就试试', level: 2 },
    { key: 's6a', parent: 's6', text: '① 把「欢迎使用思维导图」改成你的名字' },
    { key: 's6b', parent: 's6', text: '② 拉一张子卡，写一个你今天想弄懂的概念' },
    { key: 's6c', parent: 's6', text: '③ 回「导图库」用「导出」看看 Markdown / PNG', tags: ['易错'] },

    // 7 · 路径演示
    { key: 's7', text: '## 路径：脉络（演示）', level: 2 },
    { key: 's7a', parent: 's7', text: '右键任意卡片 → 路径 → 脉络：沿主干连线一路向上，到这张卡结束' },
    { key: 's7b', parent: 's7', text: '底部出现「脉络 ← N/M → 关闭」：左右箭头或「[」「]」走站' },
    { key: 's7c', parent: 's7', text: '「推导」这一轮只留入口，点了会提示下一轮再做' },
    { key: 's7d', parent: 's7', text: '脉络 = 这张卡在主干上的来路：从最上面的祖先到它自己' },
    { key: 's7e', parent: 's7', text: '换一张卡再右键一次，路径就换成那条来路' },
    { key: 's7f', parent: 's7', text: '当前站金色描边并自动居中；「关闭」或 Esc 退出' },
    { key: 's7g', parent: 's7', text: '试一试：右键「一分钟上手」下的任意一张正文卡 → 路径 → 脉络' },
  ],
  edges: [],
}

let { doc } = await call('/map/read?id=' + encodeURIComponent(id))
const root = (doc.cards || [])[0]
if (!root) throw new Error('新图没有根卡')
root.text = ROOT_TEXT
root.level = 1
root.autoSize = true
plan.attachTo = root.id

const applied = applyPlan(doc, plan, { context: buildContext(doc), images: uploaded })

const next = {
  ...doc,
  title: TITLE,
  cards: [...(doc.cards || []), ...applied.cards],
  edges: [...(doc.edges || []), ...applied.edges],
  // 先标一次自动排版：第一次打开时会按真实尺寸重排并写回，之后位置就固定了
  settings: { ...(doc.settings || {}), autoLayout: true },
}
const saved = await call('/map/save', { id, doc: next })
if (!saved.ok) throw new Error('保存失败：' + JSON.stringify(saved))
console.log(JSON.stringify({ id, cards: next.cards.length, edges: next.edges.length, images: uploaded.map((u) => u.rel) }, null, 2))
