/**
 * Mantine 在这个项目里只负责「提示浮层」，不接管页面样式。
 *
 * 1. 样式用 `styles.layer.css`：所有规则包在 `@layer mantine` 里，并且在 index.css 之前引入，
 *    于是 Tailwind 的 theme / base / components / utilities 全部排在它后面，能正常覆盖它。
 *    直接引无 layer 的 `styles.css` 会反过来压住 Tailwind 的 utilities（无 layer 优先于有 layer）。
 * 2. 主题跟随 `<html class="dark">`：ThemeToggle 只改 class，所以这里用 MutationObserver 订阅，
 *    让 Mantine 的深色变量跟着切换，不用把主题状态从现有实现里搬出来。
 */
import { useSyncExternalStore, type ReactNode } from 'react'
import { MantineProvider } from '@mantine/core'
import { Notifications } from '@mantine/notifications'
import { getAppliedTheme, type Theme } from '@/lib/theme'

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  return () => observer.disconnect()
}

/** 当前主题，并随 <html> 的 class 变化重新渲染。 */
function useAppliedTheme(): Theme {
  return useSyncExternalStore(subscribe, getAppliedTheme, () => 'light' as Theme)
}

export function MantineProviders({ children }: { children: ReactNode }) {
  const theme = useAppliedTheme()
  return (
    <MantineProvider forceColorScheme={theme}>
      {/* 提示统一从右上角出现，最多堆 3 条，5 秒后自动收起（单条可覆盖） */}
      <Notifications position="top-right" limit={3} autoClose={5000} />
      {children}
    </MantineProvider>
  )
}
