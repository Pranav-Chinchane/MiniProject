import { Database, History, LogOut, Play, UserRound } from 'lucide-react';
import { BrandMark } from './BrandMark';
import { Link, NavLink, Navigate, Outlet, useLocation } from 'react-router-dom';
import { USE_MOCK } from '../api/client';
import { useAuth } from '../auth';
import { Loading } from './ui';

export function RequireAuth({ coordinatorOnly = false }: { coordinatorOnly?: boolean }) {
  const { user, ready, isCoordinator } = useAuth();
  const location = useLocation();
  if (!ready) return <Loading label="Checking your session…" />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (coordinatorOnly && !isCoordinator) return <Navigate to="/runs" replace />;
  return <Outlet />;
}

export function Layout() {
  const { user, isCoordinator, logout } = useAuth();
  return (
    <>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <div className="shell">
        <aside className="sidebar">
          <div className="sidebar-panel">
          <Link to="/" className="brand" aria-label="Flight Scheduling and Resource Allocation System, home">
            <BrandMark size={28} />
            <div>
              FSRA System
              <small>{USE_MOCK ? 'Demo data mode' : 'Operations console'}</small>
            </div>
          </Link>
          <span className="nav-label">Workspace</span>
          <nav className="nav" aria-label="Main">
            <NavLink to="/scenarios">
              <Database size={18} aria-hidden /> Scenarios
            </NavLink>
            {isCoordinator && (
              <NavLink to="/runs/new">
                <Play size={18} aria-hidden /> Run All
              </NavLink>
            )}
            <NavLink to="/runs" end>
              <History size={18} aria-hidden /> Run history
            </NavLink>
          </nav>
          <div className="user-box">
            <div className="who">
              <UserRound size={18} aria-hidden />
              <span>{user?.username}</span>
            </div>
            <span className={`badge ${isCoordinator ? 'info' : 'neutral'}`}>
              {isCoordinator ? 'Slot Coordinator' : 'Airline Scheduler · view only'}
            </span>
            <button type="button" className="btn sm" onClick={logout}>
              <LogOut size={16} aria-hidden /> Log out
            </button>
          </div>
          </div>
        </aside>
        <main id="main" className="main" tabIndex={-1}>
          <Outlet />
        </main>
      </div>
    </>
  );
}
