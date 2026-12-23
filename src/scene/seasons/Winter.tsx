import type { Settings } from '../../lib/quality'
import { Cabin } from '../Cabin'
import { Drift } from '../Drift'
import { Ground } from '../Ground'
import { Props } from '../Props'
import { Trees } from '../Trees'

/** 冬：雪夜、聖誕樹與雪人 */
export function Winter({ settings }: { settings: Settings }) {
  return (
    <>
      <Ground />
      <Cabin bufferScale={settings.bufferScale} />
      <Trees branches={settings.branches} needles={settings.needles} />
      <Props />
      <Drift count={settings.flakes} bufferScale={settings.bufferScale} />
    </>
  )
}
