import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth';
import { Layout, RequireAuth } from './components/Layout';
import { Loading } from './components/ui';
import LoginPage from './pages/LoginPage';
import NotFoundPage from './pages/NotFoundPage';
import RunNewPage from './pages/RunNewPage';
import ScenarioDetailPage from './pages/ScenarioDetailPage';
import ScenariosPage from './pages/ScenariosPage';
import './styles.css';

// Heavy pages (charts, scroll animation) load only when visited.
const RunDashboardPage = lazy(() => import('./pages/RunDashboardPage'));
const LandingPage = lazy(() => import('./pages/LandingPage'));
const RunHistoryPage = lazy(() => import('./pages/RunHistoryPage'));

function Home() {
  const { isCoordinator } = useAuth();
  // UC-01 step 4: coordinator opens Scenarios, airline scheduler opens the stored results.
  return <Navigate to={isCoordinator ? '/scenarios' : '/runs'} replace />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <AuthProvider>
        <Routes>
          <Route
            index
            element={
              <Suspense fallback={<Loading />}>
                <LandingPage />
              </Suspense>
            }
          />
          <Route path="/login" element={<LoginPage />} />
          <Route element={<RequireAuth />}>
            <Route element={<Layout />}>
              <Route path="/console" element={<Home />} />
              <Route path="/scenarios" element={<ScenariosPage />} />
              <Route path="/scenarios/:id" element={<ScenarioDetailPage />} />
              <Route
                path="/runs"
                element={
                  <Suspense fallback={<Loading />}>
                    <RunHistoryPage />
                  </Suspense>
                }
              />
              <Route
                path="/runs/:id"
                element={
                  <Suspense fallback={<Loading label="Loading dashboard…" />}>
                    <RunDashboardPage />
                  </Suspense>
                }
              />
              <Route element={<RequireAuth coordinatorOnly />}>
                <Route path="/runs/new" element={<RunNewPage />} />
              </Route>
              <Route path="*" element={<NotFoundPage />} />
            </Route>
          </Route>
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
);
