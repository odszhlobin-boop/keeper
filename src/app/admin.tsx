import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { api, useDropAdminMutation, useElevateMutation } from '../shared/api';
import { getAdminToken, setAdminToken, toast } from '../shared/lib';
import { useAppDispatch } from './store';

interface AdminValue {
  active: boolean;
  busy: boolean;
  elevate: (password: string) => Promise<void>;
  drop: () => Promise<void>;
}

const AdminContext = createContext<AdminValue | null>(null);

export function AdminProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState(() => Boolean(getAdminToken()));
  const [busy, setBusy] = useState(false);
  const dispatch = useAppDispatch();
  const [elevateMutation] = useElevateMutation();
  const [dropMutation] = useDropAdminMutation();

  const value = useMemo<AdminValue>(() => ({
    active,
    busy,
    async elevate(password: string) {
      setBusy(true);
      try {
        const result = await elevateMutation({ password }).unwrap();
        setAdminToken(result.token);
        setActive(true);
        dispatch(api.util.invalidateTags(['Reference', 'Documents', 'Document', 'Session', 'Stats']));
        toast('Режим администратора включён', 'success');
      } finally {
        setBusy(false);
      }
    },
    async drop() {
      setBusy(true);
      try {
        await dropMutation().unwrap().catch(() => undefined);
        setAdminToken(null);
        setActive(false);
        dispatch(api.util.invalidateTags(['Reference', 'Documents', 'Document', 'Session', 'Stats']));
        toast('Режим администратора выключен', 'info');
      } finally {
        setBusy(false);
      }
    },
  }), [active, busy, dispatch, elevateMutation, dropMutation]);

  return <AdminContext.Provider value={value}>{children}</AdminContext.Provider>;
}

export function useAdmin(): AdminValue {
  const context = useContext(AdminContext);
  if (!context) throw new Error('useAdmin вне AdminProvider');
  return context;
}
