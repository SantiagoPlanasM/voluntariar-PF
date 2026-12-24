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
import { registerSw } from './pwa/registerSw';
import './styles/index.css';

watchInstall();
// Solo en el sitio compilado: en desarrollo guardaría archivos viejos entre recargas.
if (import.meta.env.PROD) void registerSw((path) => void router.navigate(path));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthProvider>
      <ChatProvider>
        <UiProvider>
          <RouteProgress router={router} />
          <RouterProvider router={router} />
          <PwaNotices />
        </UiProvider>
      </ChatProvider>
    </AuthProvider>
  </StrictMode>
);
