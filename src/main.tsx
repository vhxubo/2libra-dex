// Mantine 只用来弹提示浮层。这两行必须排在 ./index.css 之前：
// 它们的内容都在 `@layer mantine` 里，Tailwind 的 base / utilities 排在后面才能覆盖它。
import '@mantine/core/styles.layer.css'
import '@mantine/notifications/styles.layer.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './app/App'
import { MantineProviders } from './app/MantineProviders'
import { AuthProvider } from './features/auth/AuthContext'
import { registerPwa } from './lib/pwa'
import './index.css'

// 注册 PWA Service Worker：离线外壳 + 徽章图标本地缓存
registerPwa()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MantineProviders>
      <BrowserRouter>
        <AuthProvider>
          <App />
        </AuthProvider>
      </BrowserRouter>
    </MantineProviders>
  </StrictMode>,
)
