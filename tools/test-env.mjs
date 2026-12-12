/**
 * 环境层 + 外部接入层的纯逻辑单测（不依赖浏览器，几秒钟跑完）。
 *
 * 覆盖三件最容易出错、也最该锁死的事：
 *   1. 布局仲裁优先级（URL > 适配器 > 媒体查询）；
 *   2. 适配器门控（没装就不调 start，一个回调都不挂）；
 *   3. 手势的数值判定（捏合锚点、双击、长按阈值）。
 */
import {
  BREAKPOINT,
  finalizeLayout,
  guessInput,
  isTouchLike,
  normalizePointerType,
  pickLayout,
  pickVenue,
} from '../src/client/env/logic.js'
import { mergeAdapterEnv } from '../src/client/remote/merge.js'
import { CONTRACT_VERSION, hasCapability, validateAdapter } from '../src/client/remote/contract.js'
import { getBridge } from '../src/client/remote/registry.js'
import { createPocketAdapter, POCKET_LAYOUT_ATTR } from '../src/client/remote/adapters/pocket.js'
import { createUrlHintAdapter } from '../src/client/remote/adapters/url-hint.js'
import {
  LONG_PRESS_MS,
  applyPinch,
  clampZoom,
  createDoubleTap,
  createLongPress,
  distanceBetween,
  midpoint,
} from '../src/client/touch/gesture.js'

const results = []
const check = (name, ok, extra) => {
  results.push(ok)
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : ''))
}

/* ---------------------------------------------------------------- 布局仲裁 */

check('断点与 dsh-pocket 一致', BREAKPOINT === 1023)

check('pickLayout 只认 mobile/desktop', pickLayout('mobile') === 'mobile' && pickLayout('desktop') === 'desktop')
check('pickLayout 拒绝 auto/空/垃圾值', pickLayout('auto') === null && pickLayout('') === null && pickLayout(undefined) === null && pickLayout('phone') === null)
check('pickVenue 只认 local/remote', pickVenue('remote') === 'remote' && pickVenue('local') === 'local' && pickVenue('x') === null)

check(
  '适配器没意见时纯按宽度走（＝没装任何插件）',
  finalizeLayout({ adapterLayout: null, narrow: true }) === 'mobile' &&
    finalizeLayout({ adapterLayout: null, narrow: false }) === 'desktop',
)
check(
  '适配器有意见时压过宽度（平板显式选桌面）',
  finalizeLayout({ adapterLayout: 'desktop', narrow: true }) === 'desktop' &&
    finalizeLayout({ adapterLayout: 'mobile', narrow: false }) === 'mobile',
)
check('适配器给了非法值等于没意见', finalizeLayout({ adapterLayout: 'auto', narrow: false }) === 'desktop')

check(
  '输入猜测定向',
  guessInput({ coarse: true, touchPoints: 5 }) === 'touch' &&
    guessInput({ coarse: false, touchPoints: 0 }) === 'mouse',
)
check('指针类型归一化', normalizePointerType('') === 'mouse' && normalizePointerType('touch') === 'touch' && normalizePointerType('pen') === 'pen' && normalizePointerType('weird') === 'mouse')
check('pen 也算触摸优先', isTouchLike('pen') && isTouchLike('touch') && !isTouchLike('mouse'))

/* ---------------------------------------------------------------- 多适配器合并 */

const merged = mergeAdapterEnv([
  { id: 'dsh-pocket', priority: 10, env: { layout: 'mobile', venue: 'remote' } },
  { id: 'url-layout-hint', priority: 100, env: { layout: 'desktop' } },
])
check('高优先级赢（URL 压过 pocket）', merged.layout === 'desktop' && merged.source === 'url-layout-hint', JSON.stringify(merged))
check('低优先级仍能补空字段', merged.venue === 'remote', String(merged.venue))

const merged2 = mergeAdapterEnv([
  { id: 'a', priority: 1, env: { safeBottom: 34 } },
  { id: 'b', priority: 5, env: { layout: 'mobile' } },
])
check('safeBottom 从没人竞争的适配器取', merged2.safeBottom === 34 && merged2.layout === 'mobile' && merged2.venue === null)

const merged3 = mergeAdapterEnv([])
check('空列表 → 全 null（交给媒体查询）', merged3.layout === null && merged3.venue === null && merged3.source === null)

/* ---------------------------------------------------------------- 契约校验 */

const goodAdapter = {
  id: 'demo',
  contract: 1,
  detect: () => true,
  readEnv: () => ({ layout: 'mobile' }),
  capabilities: ['layout-override'],
}
check('合法适配器通过', validateAdapter(goodAdapter).ok)
check('契约版本常量是 1', CONTRACT_VERSION === 1)
check('缺 id 被拒', !validateAdapter({ ...goodAdapter, id: '' }).ok)
check('非法 id 被拒', !validateAdapter({ ...goodAdapter, id: '有空格 id' }).ok)
check('缺 detect 被拒', !validateAdapter({ ...goodAdapter, detect: undefined }).ok)
check('契约比本插件新被拒（旧版插件遇到新适配器不崩）', !validateAdapter({ ...goodAdapter, contract: 99 }).ok)
check('capabilities 乱给被拒', !validateAdapter({ ...goodAdapter, capabilities: 'layout-override' }).ok)
check('能力判断', hasCapability(goodAdapter, 'layout-override') && !hasCapability(goodAdapter, 'venue-remote'))

/* ---------------------------------------------------------------- 注册表门控 */

function fakeWindow() {
  return { console: { log() {}, warn() {} } }
}

{
  const win = fakeWindow()
  const bridge = getBridge(win)
  check('注册表是 window 上的单例', win.__DSH_REMOTE__ === bridge && getBridge(win) === bridge)

  let started = 0
  let stopped = 0
  const missing = {
    id: 'not-installed',
    contract: 1,
    detect: () => false,
    start: () => {
      started += 1
    },
    stop: () => {
      stopped += 1
    },
  }
  const dispose = bridge.register(missing)
  check('没装 → 不调 start（门控）', started === 0, 'start 调用 ' + started + ' 次')
  check('没装 → 不进注册表', bridge.list().length === 0)
  check('没装 → dispose 是空函数且可重复调用', typeof dispose === 'function' && (dispose(), dispose(), started === 0))

  let started2 = 0
  let stopped2 = 0
  let notified = 0
  const unsub = bridge.subscribe(() => {
    notified += 1
  })
  const installed = {
    id: 'installed',
    name: '已装',
    contract: 1,
    priority: 5,
    capabilities: ['layout-override'],
    detect: () => true,
    start: (ctx) => {
      started2 += 1
      ctx.notify()
    },
    stop: () => {
      stopped2 += 1
    },
    readEnv: () => ({ layout: 'mobile' }),
  }
  const dispose2 = bridge.register(installed)
  check('装了 → start 一次', started2 === 1)
  check('装了 → 进注册表且带元信息', bridge.list().length === 1 && bridge.list()[0].id === 'installed' && bridge.list()[0].name === '已装')
  check('注册会广播给订阅者', notified >= 1, 'notified=' + notified)
  check('env() 拿到适配器结论', bridge.env().layout === 'mobile' && bridge.env().source === 'installed')

  dispose2()
  check('dispose → stop 一次并移出注册表', stopped2 === 1 && bridge.list().length === 0)
  dispose2()
  check('dispose 幂等', stopped2 === 1)

  // 坏适配器必须被隔离：不能把整个注册表带崩
  const throwing = {
    id: 'broken',
    contract: 1,
    detect: () => {
      throw new Error('boom')
    },
    start: () => {},
  }
  const dispose3 = bridge.register(throwing)
  check('detect 抛错按「没装」处理且不抛给调用方', typeof dispose3 === 'function' && bridge.list().length === 0)

  const badRead = {
    id: 'bad-read',
    contract: 1,
    detect: () => true,
    start: () => {},
    readEnv: () => {
      throw new Error('nope')
    },
  }
  const dispose4 = bridge.register(badRead)
  check('readEnv 抛错 → 当它没意见，不影响别人', bridge.env().layout === null)
  dispose4()
  unsub()
}

/* ---------------------------------------------------------------- 两个内置适配器 */

{
  // pocket：一个 body 属性同时回答「在不在」和「听谁的」
  const makeWin = (value) => {
    const attributes = value === null ? {} : { [POCKET_LAYOUT_ATTR]: value }
    const listeners = []
    const body = {
      getAttribute: (name) => (name in attributes ? attributes[name] : null),
      hasAttribute: (name) => name in attributes,
    }
    return {
      document: { body },
      MutationObserver: class {
        constructor(cb) {
          this.cb = cb
        }
        observe() {
          listeners.push(this)
        }
        disconnect() {
          const at = listeners.indexOf(this)
          if (at >= 0) listeners.splice(at, 1)
        }
      },
      __listeners: listeners,
      __attributes: attributes,
      console: { log() {}, warn() {} },
    }
  }

  const none = makeWin(null)
  const a1 = createPocketAdapter(none)
  check('pocket 没装 → detect 为假', a1.detect() === false)
  check('pocket 没装 → readEnv 空对象', Object.keys(a1.readEnv()).length === 0)

  const mobile = makeWin('mobile')
  const a2 = createPocketAdapter(mobile)
  check('pocket 装了（mobile）→ detect 为真', a2.detect() === true)
  check('pocket 装了 → layout=mobile + venue=remote', a2.readEnv().layout === 'mobile' && a2.readEnv().venue === 'remote')

  const desktop = makeWin('desktop')
  const a3 = createPocketAdapter(desktop)
  check('pocket 走桌面布局时也算装了（窄屏强制桌面场景）', a3.detect() === true && a3.readEnv().layout === 'desktop')

  // start 只挂一个属性观察器，stop 要拔掉
  let notified = 0
  a2.start({ notify: () => (notified += 1) })
  check('pocket start 只挂 1 个观察器', mobile.__listeners.length === 1)
  mobile.__listeners[0].cb([{ attributeName: POCKET_LAYOUT_ATTR }])
  check('属性变化会通知', notified === 1)
  mobile.__listeners[0].cb([{ attributeName: 'class' }])
  check('无关属性变化不通知', notified === 1)
  a2.stop()
  check('pocket stop 拔掉观察器', mobile.__listeners.length === 0)

  // url 提示
  const urlWin = (search) => ({ location: { search }, URLSearchParams })
  const u1 = createUrlHintAdapter(urlWin('?dsh-layout=mobile'))
  check('URL 带 dsh-layout 即生效', u1.detect() === true && u1.readEnv().layout === 'mobile')
  const u2 = createUrlHintAdapter(urlWin('?mm-layout=desktop'))
  check('URL 带 mm-layout 即生效', u2.detect() === true && u2.readEnv().layout === 'desktop')
  const u3 = createUrlHintAdapter(urlWin('?dsh-layout=auto'))
  check('URL 带 auto 等于没意见', u3.detect() === false)
  check('无参数不生效', createUrlHintAdapter(urlWin('')).detect() === false)
  check('URL 适配器优先级压过 pocket', u1.priority > createPocketAdapter(mobile).priority)
}

/* ---------------------------------------------------------------- 手势数值 */

check('两点距离', Math.abs(distanceBetween({ x: 0, y: 0 }, { x: 3, y: 4 }) - 5) < 1e-9)
const mid = midpoint({ x: 0, y: 0 }, { x: 4, y: 8 })
check('两点中点', mid.x === 2 && mid.y === 4)

const pinch = applyPinch({
  baseView: { x: 0, y: 0, zoom: 1 },
  baseDistance: 100,
  distance: 200,
  cx: 300,
  cy: 200,
})
check('捏合放大 2 倍', Math.abs(pinch.zoom - 2) < 1e-9, 'zoom=' + pinch.zoom)
// 锚点不动：屏幕点 (300,200) 在放大前后对应同一个世界坐标
check('捏合锚点不漂', Math.abs(pinch.x - -300) < 1e-9 && Math.abs(pinch.y - -200) < 1e-9, pinch.x + ',' + pinch.y)

const pinchOut = applyPinch({ baseView: { x: 0, y: 0, zoom: 1 }, baseDistance: 100, distance: 10, cx: 0, cy: 0 })
check('缩放下限被夹住', pinchOut.zoom === 0.18, String(pinchOut.zoom))
check('clampZoom 上下限', clampZoom(999) === 2.6 && clampZoom(0.0001) === 0.18)

const dbl = createDoubleTap()
check('双击：第一次不算', dbl.press({ t: 1000, x: 10, y: 10, id: 'a' }) === false)
check('双击：同位置同目标 300ms 内算', dbl.press({ t: 1300, x: 12, y: 11, id: 'a' }) === true)
check('双击：位置差太大不算', dbl.press({ t: 2000, x: 10, y: 10, id: 'a' }) === false && dbl.press({ t: 2200, x: 40, y: 10, id: 'a' }) === false)
check('双击：换了目标不算', dbl.press({ t: 3000, x: 10, y: 10, id: 'a' }) === false && dbl.press({ t: 3100, x: 10, y: 10, id: 'b' }) === false)

{
  // 手动时钟：不真的等 450ms
  let now = 0
  let timer = null
  let cleared = 0
  const clock = {
    setTimeout: (fn, delay) => {
      timer = { fn, at: now + delay }
      return 1
    },
    clearTimeout: () => {
      timer = null
      cleared += 1
    },
  }
  let fired = 0
  const lp = createLongPress({ onFire: () => (fired += 1), ...clock })
  lp.start(100, 100)
  check('长按定时器按 450ms 排期', timer && timer.at === LONG_PRESS_MS, timer ? String(timer.at) : 'null')
  lp.move(104, 103)
  check('容差内的微动不取消', timer !== null)
  lp.move(140, 100)
  check('超出容差即取消', timer === null)
  lp.end()

  lp.start(0, 0)
  const beforeFire = cleared
  timer.fn()
  check('到点触发', fired === 1)
  check('触发后标记为 fired', lp.fired === true)
  lp.move(999, 999)
  check('触发后移动不再影响（不再排期/取消）', cleared === beforeFire)
  lp.end()
  check('end 收尾不重复取消', cleared === beforeFire)
}

console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
if (results.some((r) => !r)) process.exitCode = 1
