import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import './index.css';
import { Layout } from './components/Layout.tsx';
import { OverviewPage } from './pages/OverviewPage.tsx';
import { ChannelPage } from './pages/ChannelPage.tsx';
import { NewChannelPage } from './pages/NewChannelPage.tsx';
import { PlaceholderPage } from './pages/PlaceholderPage.tsx';

const queryClient = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false } } });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<OverviewPage />} />
            <Route path="channels/new" element={<NewChannelPage />} />
            <Route path="channels/:id" element={<ChannelPage />} />
            <Route path="jobs" element={<PlaceholderPage title="Live jobs" milestone="M2" />} />
            <Route path="settings" element={<PlaceholderPage title="Settings" milestone="M2" />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
