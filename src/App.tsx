import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { getUserStorageScope, loadSession, saveSession, subscribeSignOut } from './lib/storage';
import type { PiUserSession } from './lib/types';
import { DashboardApp } from './pages/DashboardApp';
import { LandingPage } from './pages/LandingPage';
import { SupportPage } from './pages/SupportPage';

function isPiBrowser(): boolean {
  return typeof navigator !== 'undefined' && /PiBrowser/i.test(navigator.userAgent);
}

const SIGN_OUT_STORAGE_WARNING =
  'Signed out for this tab, but device storage blocked clearing your saved session. On a shared phone, clear site data or close the browser before handing it off.';

export function App() {
  const [session, setSession] = useState<PiUserSession | null>(() => loadSession());
  const [sessionNotPersisted, setSessionNotPersisted] = useState(false);
  const [signOutWarning, setSignOutWarning] = useState<string | null>(null);

  useEffect(() => {
    return subscribeSignOut(() => {
      setSession(null);
      setSessionNotPersisted(false);
    });
  }, []);

  const handleSignIn = async () => {
    if (
      isPiBrowser() &&
      typeof window !== 'undefined' &&
      window.Pi &&
      typeof window.Pi.authenticate === 'function'
    ) {
      try {
        window.Pi.init?.({ version: '2.0', sandbox: false });
        const auth = await Promise.race([
          window.Pi.authenticate(['username', 'payments']),
          new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 4000)),
        ]);
        if (auth?.user?.username) {
          const next: PiUserSession = {
            uid: auth.user.uid,
            username: auth.user.username,
            mode: 'pi_browser',
            signedInAt: Date.now(),
          };
          const persisted = saveSession(next);
          setSessionNotPersisted(!persisted);
          setSignOutWarning(null);
          setSession(next);
          return;
        }
      } catch {
        // Fall back to local preview session if Pi Browser auth is unavailable
      }
    }

    const previewSession: PiUserSession = {
      uid: `pi-preview-${Date.now().toString(36)}`,
      username: 'pioneer_scholar',
      mode: 'preview',
      signedInAt: Date.now(),
    };
    const persisted = saveSession(previewSession);
    setSessionNotPersisted(!persisted);
    setSignOutWarning(null);
    setSession(previewSession);
  };

  const handleSignOut = () => {
    const cleared = saveSession(null);
    setSession(null);
    setSessionNotPersisted(false);
    setSignOutWarning(cleared ? null : SIGN_OUT_STORAGE_WARNING);
  };

  return (
    <BrowserRouter>
      <Routes>
        <Route
          path="/"
          element={
            session ? (
              <DashboardApp
                key={getUserStorageScope(session) ?? 'default'}
                session={session}
                onSignOut={handleSignOut}
                sessionNotPersisted={sessionNotPersisted}
              />
            ) : (
              <LandingPage
                onSignIn={handleSignIn}
                signOutWarning={signOutWarning}
                onDismissSignOutWarning={() => setSignOutWarning(null)}
              />
            )
          }
        />
        <Route path="/support" element={<SupportPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
