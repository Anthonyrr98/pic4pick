import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { HashRouter, Route, Routes } from 'react-router-dom';
import './App.css';
import './themes/themes.css';
import './themes/darkroom.css';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AppIntro, AppLoading } from './components/AppLoading';
import { EntryMotionContext } from './contexts/EntryMotionContext';

const AdminPage = lazy(() =>
  import('./pages/Admin.jsx').then((module) => ({ default: module.AdminPage }))
);
const GalleryPage = lazy(() =>
  import('./pages/Gallery.jsx').then((module) => ({ default: module.GalleryPage }))
);

function PageReady({ onReady, inert, children }) {
  useEffect(() => { onReady(); }, [onReady]);
  return <div inert={inert}>{children}</div>;
}

function App() {
  const [introVisible, setIntroVisible] = useState(() => document.documentElement.hasAttribute('data-welcome'));
  const [introPlayed, setIntroPlayed] = useState(false);
  const [pageReady, setPageReady] = useState(false);
  const reveal = introPlayed && pageReady;
  const markIntroPlayed = useCallback(() => setIntroPlayed(true), []);
  const markReady = useCallback(() => setPageReady(true), []);
  const dismissIntro = useCallback(() => setIntroVisible(false), []);

  return (
    <ErrorBoundary>
      <EntryMotionContext.Provider value={!introVisible || reveal}>
        {introVisible && <AppIntro reveal={reveal} onPlayed={markIntroPlayed} onComplete={dismissIntro} />}
        <HashRouter>
          <Suspense fallback={introVisible ? null : <AppLoading />}>
            <PageReady onReady={markReady} inert={introVisible}>
              <Routes>
                <Route path="/" element={<GalleryPage />} />
                <Route path="/admin" element={<AdminPage />} />
              </Routes>
            </PageReady>
          </Suspense>
        </HashRouter>
      </EntryMotionContext.Provider>
    </ErrorBoundary>
  );
}

export default App;
