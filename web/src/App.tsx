import { Navigate, Route, Routes, useLocation, Link } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useAuth } from './auth';
import { Spinner, Logo } from './components/ui';
import { Landing } from './pages/Landing';
import { AuthPage } from './pages/AuthPage';
import { Dashboard } from './pages/Dashboard';
import { TreePage } from './pages/TreePage';
import { InvitePage } from './pages/InvitePage';
import { ForgotPage, ResetPage, VerifyPage } from './pages/EmailPages';

function RequireAuth({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <Spinner />;
  if (!me?.user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname)}`} replace />;
  return <>{children}</>;
}

function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
      <Logo />
      <h1 className="text-3xl font-semibold">This page does not exist</h1>
      <p className="text-ink-soft">The link may be old or mistyped.</p>
      <Link to="/" className="btn-primary">Back to the start</Link>
    </div>
  );
}

export function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/signup" element={<AuthPage mode="signup" />} />
      <Route path="/login" element={<AuthPage mode="login" />} />
      <Route path="/app" element={<RequireAuth><Dashboard /></RequireAuth>} />
      <Route path="/tree/:treeId" element={<RequireAuth><TreePage /></RequireAuth>} />
      <Route path="/s/:token" element={<TreePage isPublic />} />
      <Route path="/invite/:token" element={<InvitePage />} />
      <Route path="/verify/:token" element={<VerifyPage />} />
      <Route path="/forgot" element={<ForgotPage />} />
      <Route path="/reset/:token" element={<ResetPage />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
