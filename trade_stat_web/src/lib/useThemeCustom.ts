import { useEffect, useState } from 'react'
import {
  getThemeCustom,
  subscribeThemeCustom,
  type ThemeCustom,
} from '@/lib/themeCustom'

/** 订阅当前主题定制（本页改动与其他标签页改动都会同步） */
export function useThemeCustom(): ThemeCustom {
  const [custom, setCustom] = useState<ThemeCustom>(getThemeCustom)
  useEffect(() => subscribeThemeCustom(() => setCustom(getThemeCustom())), [])
  return custom
}
