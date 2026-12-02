import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import './index.css';
import { Layout } from './components/Layout.tsx';
import { OverviewPage } from './pages/OverviewPage.tsx';
import { ChannelPage } from './pages/ChannelPage.tsx';
import { NewChannelPage } from './pages/NewChannelPage.tsx';
import { VideoPage } from './pages/VideoPage.tsx';
import { JobsPage } from './pages/JobsPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { SchedulePage } from './pages/SchedulePage.tsx';
import { StatsPage } from './pages/StatsPage.tsx';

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
            <Route path="videos/:id" element={<VideoPage />} />
            <Route path="jobs" element={<JobsPage />} />
            <Route path="jobs/:id" element={<JobsPage />} />
            <Route path="schedule" element={<SchedulePage />} />
            <Route path="stats" element={<StatsPage />} />
            <Route path="settings" element={<SettingsPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
