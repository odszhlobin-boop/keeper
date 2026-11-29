import { Routes, Route } from 'react-router-dom';
import { ConfirmProvider, Toaster } from '../shared/ui';
import { Shell } from '../widgets/Shell';
import { DocumentsPage } from '../pages/DocumentsPage';
import { DocumentPage } from '../pages/DocumentPage';
import { ValidityPage } from '../pages/ValidityPage';
import { AdminReferencePage } from '../pages/AdminReferencePage';
import { AdminSettingsPage } from '../pages/AdminSettingsPage';
import { TrashPage } from '../pages/TrashPage';
import { NotFoundPage } from '../pages/NotFoundPage';

export function App() {
  return (
    <ConfirmProvider>
      <Routes>
        <Route element={<Shell />}>
          <Route index element={<DocumentsPage />} />
          <Route path="documents/:id" element={<DocumentPage />} />
          <Route path="validity" element={<ValidityPage />} />
          <Route path="trash" element={<TrashPage />} />
          <Route path="admin/reference" element={<AdminReferencePage />} />
          <Route path="admin/settings" element={<AdminSettingsPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
      <Toaster />
    </ConfirmProvider>
  );
}
