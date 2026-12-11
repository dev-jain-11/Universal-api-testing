import { useState } from 'react';
import { useSettings } from './hooks/useSettings';
import { CollectionPage } from './pages/CollectionPage';
import { DataSourcesPage } from './pages/DataSourcesPage';
import { EnvironmentsPage } from './pages/EnvironmentsPage';
import { ManualPage } from './pages/ManualPage';
import { ResultsPage } from './pages/ResultsPage';
import type { Page, ParsedCollectionView } from './types';

const TABS: Array<[Page, string]> = [
  ['environments', 'Environments'],
  ['data-sources', 'Data Sources'],
  ['manual', 'Manual request'],
  ['collection', 'Postman collection'],
  ['results', 'Results'],
];

export function App() {
  const { settings, error, reload, save } = useSettings();
  const [page, setPage] = useState<Page>('manual');
  const [executionId, setExecutionId] = useState<string | null>(null);
  const [collection, setCollection] = useState<ParsedCollectionView | null>(null);

  const showExecution = (id: string) => {
    setExecutionId(id);
    setPage('results');
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo">UATP</span>
          <span className="muted small">Universal API Testing Platform</span>
        </div>
        <nav>
          {TABS.map(([key, label]) => (
            <button type="button" key={key} className={`tab ${page === key ? 'active' : ''}`} onClick={() => setPage(key)}>
              {label}
            </button>
          ))}
        </nav>
        {settings && (
          <div className="env-pill small">
            <span><b>A</b> {settings.environmentA.name}</span>
            <span><b>B</b> {settings.environmentB.name}</span>
          </div>
        )}
      </header>
      <main>
        {error && (
          <div className="error-box">
            {error} <button type="button" onClick={() => void reload()}>Retry</button>
          </div>
        )}
        {!settings && !error && <p className="muted">Loading…</p>}
        {settings && page === 'environments' && <EnvironmentsPage settings={settings} onSave={save} />}
        {settings && page === 'data-sources' && <DataSourcesPage />}
        {settings && page === 'manual' && <ManualPage settings={settings} onExecuted={setExecutionId} />}
        {settings && page === 'collection' && (
          <CollectionPage settings={settings} collection={collection} onCollection={setCollection} onExecutionStarted={showExecution} />
        )}
        {settings && page === 'results' && <ResultsPage executionId={executionId} onSelect={setExecutionId} />}
      </main>
    </div>
  );
}
