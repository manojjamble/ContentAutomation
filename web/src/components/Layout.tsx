import { NavLink, Outlet } from 'react-router-dom';

const nav = [
  { to: '/', label: 'Overview', end: true },
  { to: '/jobs', label: 'Live jobs' },
  { to: '/settings', label: 'Settings' },
];

export function Layout() {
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
              {n.label}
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
