import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { AuthProvider } from './lib/AuthContext';
import { ChatProvider } from './lib/ChatContext';
import { router } from './app/routes';
import { UiProvider } from './app/ui/UiProvider';
import { PwaNotices } from './app/layout/PwaNotices';
import { RouteProgress } from './app/layout/RouteProgress';
import { watchInstall } from './pwa/install';
import { OfflineCopy } from './pwa/OfflineCopy';
import './styles/index.css';

watchInstall();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthProvider>
      <ChatProvider>
        <UiProvider>
          <RouteProgress router={router} />
          <RouterProvider router={router} />
          <PwaNotices />
          {/* Solo en el sitio compilado: en desarrollo guardaría archivos viejos entre recargas. */}
          {import.meta.env.PROD && <OfflineCopy navigate={(path) => void router.navigate(path)} />}
        </UiProvider>
      </ChatProvider>
    </AuthProvider>
  </StrictMode>
);
