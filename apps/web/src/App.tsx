import { Link, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { EmptyState, Panel } from './components/ui';
import { SessionProvider } from './lib/session';
import { ActivityFeed } from './pages/ActivityFeed';
import { Briefing } from './pages/Briefing';
import { Dashboard } from './pages/Dashboard';
import { IssuesAndPulls } from './pages/IssuesAndPulls';
import { MonitorDetail, Monitoring } from './pages/Monitoring';
import { ProjectDetail, Projects } from './pages/Projects';
import { Repositories, RepositoryDetail } from './pages/Repositories';
import { Settings } from './pages/Settings';
import { Tasks } from './pages/Tasks';

function NotFound() {
  return (
    <Panel>
      <EmptyState
        title="This page does not exist"
        action={
          <Link to="/" className="font-semibold text-accent">
            Go to Today
          </Link>
        }
      >
        The address may be mistyped, or the item may have been removed.
      </EmptyState>
    </Panel>
  );
}

export function App() {
  return (
    <SessionProvider>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<Dashboard />} />
          <Route path="repositories" element={<Repositories />} />
          <Route path="repositories/:id" element={<RepositoryDetail />} />
          <Route path="issues" element={<IssuesAndPulls />} />
          <Route path="projects" element={<Projects />} />
          <Route path="projects/:id" element={<ProjectDetail />} />
          <Route path="tasks" element={<Tasks />} />
          <Route path="monitoring" element={<Monitoring />} />
          <Route path="monitoring/:id" element={<MonitorDetail />} />
          <Route path="briefing" element={<Briefing />} />
          <Route path="activity" element={<ActivityFeed />} />
          <Route path="settings" element={<Settings />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </SessionProvider>
  );
}
