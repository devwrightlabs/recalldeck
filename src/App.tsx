import { useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { loadSession, saveSession } from './lib/storage';
import type { PiUserSession } from './lib/types';
import { DashboardApp } from './pages/DashboardApp';
import { LandingPage } from './pages/LandingPage';
import { SupportPage } from './pages/SupportPage';

function isPiBrowser(): boolean {
  return typeof navigator !== 'undefined' && /PiBrowser/i.test(navigator.userAgent);
}

export function App() {
  const [session, setSession] = useState<PiUserSession | null>(() => loadSession());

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
          saveSession(next);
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
    saveSession(previewSession);
    setSession(previewSession);
  };

  const handleSignOut = () => {
    saveSession(null);
    setSession(null);
  };

  return (
    <BrowserRouter>
      <Routes>
        <Route
          path="/"
          element={
            session ? (
              <DashboardApp session={session} onSignOut={handleSignOut} />
            ) : (
              <LandingPage onSignIn={handleSignIn} />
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
