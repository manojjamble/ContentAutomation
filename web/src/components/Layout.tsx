import { useQuery } from '@tanstack/react-query';
import { NavLink, Outlet } from 'react-router-dom';
import { api } from '../api.ts';
import { useGlobalJobStream } from '../hooks/useStreams.ts';

const nav = [
  { to: '/', label: 'Overview', end: true },
  { to: '/jobs', label: 'Live jobs' },
  { to: '/schedule', label: 'Schedule' },
  { to: '/stats', label: 'Stats' },
  { to: '/settings', label: 'Settings' },
];

export function Layout() {
  useGlobalJobStream();
  const { data: jobs = [] } = useQuery({ queryKey: ['jobs'], queryFn: () => api.jobs.list() });
  const running = jobs.filter((j) => j.status === 'running').length;
  const queued = jobs.filter((j) => j.status === 'queued').length;
  return (
    <div className="flex min-h-screen">
      <aside className="w-52 shrink-0 border-r border-slate-800 bg-slate-900/60 p-4">
        <div className="mb-6 text-lg font-bold tracking-tight">
          Channel<span className="text-indigo-400">Ops</span>
        </div>
        <nav className="flex flex-col gap-1">
          {nav.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              className={({ isActive }) =>
                `rounded-md px-3 py-1.5 text-sm ${isActive ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'}`
              }
            >
              <span className="flex items-center justify-between">
                {n.label}
                {n.to === '/jobs' && running + queued > 0 && (
                  <span className="rounded-full bg-indigo-600 px-1.5 text-xs text-white" title={`${running} running, ${queued} queued`}>
                    {running}
                    {queued ? `+${queued}` : ''}
                  </span>
                )}
              </span>
            </NavLink>
          ))}
        </nav>
      </aside>
      <main className="min-w-0 flex-1 p-6">
        <Outlet />
      </main>
    </div>
  );
}
