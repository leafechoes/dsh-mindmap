/**
 * 卡片模型里的一处**派生**判定：这张卡是「图占主位」还是「文字为主、图当插图」。
 *
 * 以前这是一个存下来的字段 `card.type = 'figure'`，但它只影响渲染，于是有三个别扭处：
 *   · 图注和正文是同一个 `text` 字段，改长以后类型不会跟着变（方框里挤一段字）；
 *   · 90 字这条线用户不知道，也不会有任何提示；
 *   · 多一个「图解卡」类型要维护，可它其实只是「图当内容 / 图当插图」两种排法。
 *
 * 现在改成由内容推：**有主图（card.image）+ 文字短到只够当图注** 才图占主位，
 * 于是把图注改长它就自然退回「文字为主、图跟在后面」，不用再记一个类型。
 *
 * `card.type` 仍然写（旧数据、`tools/` 里的截图与验收脚本还在读它），但**不再参与判定**。
 */
export const FIGURE_TEXT_MAX = 90
export const FIGURE_LINES_MAX = 2

/** 这段话短得像图注吗（≤90 字、≤2 行；空文字也算）。 */
export function isShortCaption(text) {
  const value = String(text || '').trim()
  if (!value) return true
  return value.length <= FIGURE_TEXT_MAX && value.split('\n').length <= FIGURE_LINES_MAX
}

/** 这张卡图占主位吗：有主图，且文字短得像图注。 */
export function isFigureCard(card) {
  if (!card || !card.image) return false
  return isShortCaption(card.text)
}
