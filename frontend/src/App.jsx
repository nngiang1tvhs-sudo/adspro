import { Routes, Route, Navigate } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import Layout from './components/Layout';
import LoginPage from './pages/LoginPage';
import CampaignsPage from './pages/CampaignsPage';
import GoogleDatasetsPage from './pages/GoogleDatasetsPage';
import RulesPage from './pages/RulesPage';
import HistoryPage from './pages/HistoryPage';
import ConnectPage from './pages/ConnectPage';
import SettingsPage from './pages/SettingsPage';

const ProtectedRoute = ({ children }) => {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-slate-400">Đang tải...</div>
      </div>
    );
  }

  if (!user) return <Navigate to="/login" replace />;
  return children;
};

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />

      <Route
        path="/"
        element={
          <ProtectedRoute>
            <Layout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="/campaigns" replace />} />
        <Route path="dashboard" element={<Navigate to="/campaigns" replace />} />
        <Route path="campaigns" element={<CampaignsPage />} />
        <Route path="rules" element={<RulesPage />} />
        <Route path="rules/google-datasets" element={<GoogleDatasetsPage />} />
        <Route path="history" element={<HistoryPage />} />
        <Route path="connect" element={<ConnectPage />} />
        <Route path="settings" element={<SettingsPage />} />
      </Route>

      <Route path="*" element={<Navigate to="/campaigns" replace />} />
    </Routes>
  );
}
