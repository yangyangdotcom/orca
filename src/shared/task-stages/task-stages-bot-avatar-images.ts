import ditlo from '../../../resources/borca/bot-avatars/ditlo.png?inline'
import duricorEmcTool from '../../../resources/borca/bot-avatars/duricor-emc-tool.png?inline'
import duricorWpt5g from '../../../resources/borca/bot-avatars/duricor-wpt-5g.png?inline'
import duricor from '../../../resources/borca/bot-avatars/duricor.png?inline'
import fanqie from '../../../resources/borca/bot-avatars/fanqie.png?inline'
import jinbaolai from '../../../resources/borca/bot-avatars/jinbaolai.png?inline'
import lele from '../../../resources/borca/bot-avatars/lele.png?inline'
import mayou from '../../../resources/borca/bot-avatars/mayou.png?inline'
import paratant from '../../../resources/borca/bot-avatars/paratant.png?inline'
import vision from '../../../resources/borca/bot-avatars/vision.png?inline'
import whippets from '../../../resources/borca/bot-avatars/whippets.png?inline'
import xiaoyao from '../../../resources/borca/bot-avatars/xiaoyao.png?inline'
import zhangxin from '../../../resources/borca/bot-avatars/zhangxin.png?inline'
import zhy from '../../../resources/borca/bot-avatars/zhy.png?inline'

/**
 * Borca Bots view (docs/borca-bots-view.md): the real Grok Bot sidebar icons of Ben's work bots,
 * cropped from his sidebar screenshots into resources/borca/bot-avatars/ (96x96 RGBA PNG).
 * Vite inlines each file as a data:image/png;base64 URI (`?inline`), so the renderer and main
 * bundles carry them and nothing is read from disk at run time.
 *
 * Keys are the asset names that task-stages.json bots.list[].avatar.image may name; nothing else
 * is loadable by name.
 */
export const BUNDLED_BOT_AVATAR_IMAGES: Readonly<Record<string, string>> = {
  ditlo,
  duricor,
  'duricor-emc-tool': duricorEmcTool,
  'duricor-wpt-5g': duricorWpt5g,
  fanqie,
  jinbaolai,
  lele,
  mayou,
  paratant,
  vision,
  whippets,
  xiaoyao,
  zhangxin,
  zhy
}

/** Bot id → its bundled icon, used when the bot sets no avatar.image. */
export const DEFAULT_BOT_AVATAR_IMAGES: Readonly<Record<string, string>> = {
  zhy: 'zhy',
  fanqie: 'fanqie',
  xiaoyao: 'xiaoyao',
  zhangxin: 'zhangxin',
  mayou: 'mayou',
  lele: 'lele',
  jinbaolai: 'jinbaolai',
  vision: 'vision',
  duricor: 'duricor',
  '78de0b09-f5e2-41a2-9e43-a5413ae7ac77': 'duricor-wpt-5g',
  'dc4cbd99-dc2c-4768-8a5c-9c7283029de0': 'duricor-emc-tool',
  ditlo: 'ditlo',
  whippets: 'whippets'
}
