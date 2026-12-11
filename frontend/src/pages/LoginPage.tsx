import { ArrowLeft, LogIn } from 'lucide-react';
import { BrandMark } from '../components/BrandMark';
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { USE_MOCK } from '../api/client';
import { ApiError } from '../api/errors';
import { useAuth } from '../auth';
import { Field, Notice } from '../components/ui';

export default function LoginPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to="/console" replace />;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await login(username.trim(), password);
      const from = (location.state as { from?: string } | null)?.from;
      navigate(from && from !== '/login' && from !== '/' ? from : '/console', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? 'Invalid username or password.' : (err as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="login-page">
      <section className="card login-card" aria-labelledby="login-title">
        <div className="card-head">
          <div className="brand">
            <BrandMark size={32} />
            <div>
              <h1 id="login-title" style={{ fontSize: 20, fontWeight: 600, letterSpacing: '-0.02em' }}>
                Sign in to FSRA
              </h1>
              <small>Flight Scheduling &amp; Resource Allocation</small>
            </div>
          </div>
        </div>
        <div className="card-body">
          <form onSubmit={onSubmit} noValidate>
            {params.get('expired') && <Notice tone="warn">Your session has ended. Please log in again.</Notice>}
            {error && <Notice tone="error">{error}</Notice>}
            <Field id="username" label="Username">
              <input
                id="username"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                autoFocus
              />
            </Field>
            <Field id="password" label="Password">
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </Field>
            <button type="submit" className="btn primary" disabled={busy || !username || !password}>
              {busy ? <span className="spinner" aria-hidden /> : <LogIn size={18} aria-hidden />}
              Log in
            </button>
            {USE_MOCK && (
              <p className="small muted">
                Mock mode accounts: <span className="mono">coordinator / coord123</span> (full access) and{' '}
                <span className="mono">scheduler / sched123</span> (view only).
              </p>
            )}
          </form>
        </div>
      </section>
      <Link to="/" className="login-back">
        <ArrowLeft size={15} aria-hidden /> Back to the overview
      </Link>
    </main>
  );
}
