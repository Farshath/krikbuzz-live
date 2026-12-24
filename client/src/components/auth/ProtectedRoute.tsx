import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import type { UserRole } from '../../types/auth';

interface ProtectedRouteProps {
  allowedRoles?: UserRole[];
}

export function ProtectedRoute({ allowedRoles }: ProtectedRouteProps) {
  const { isAuthenticated, user } = useAuth();
  const location = useLocation();

  if (!isAuthenticated || !user) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return (
      <section
        role="alert"
        className="mx-auto w-full max-w-lg rounded-2xl border border-rose-500/30 bg-navy-900 p-6 text-center sm:p-8"
      >
        <h1 className="text-xl font-semibold text-white">Access Restricted</h1>
        <p className="mt-2 text-sm text-slate-300">
          Your account role ({user.role}) does not have permission to view this section.
        </p>
      </section>
    );
  }

  return <Outlet />;
}
