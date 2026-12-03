import { Link } from 'react-router-dom';
import { useAdmin } from '../app/admin';
import { useGetDocumentsQuery, usePurgeDocumentMutation, useRestoreDocumentMutation } from '../shared/api';
import { Button, EmptyState, SkeletonRows, ValidityStamp, useConfirm } from '../shared/ui';
import { formatDate, toast } from '../shared/lib';

export function TrashPage() {
  const { active } = useAdmin();
  const { data, isFetching } = useGetDocumentsQuery({ trash: 1, _limit: 200 }, { skip: !active });
  const [restore] = useRestoreDocumentMutation();
  const [purge] = usePurgeDocumentMutation();
  const confirm = useConfirm();

  if (!active) {
    return (
      <section className="content">
        <EmptyState
          title="Корзина доступна в админ-режиме"
          description="Включите админ-режим кнопкой в шапке."
          action={<Link to="/"><Button>К реестру</Button></Link>}
        />
      </section>
    );
  }

  const items = data?.items || [];

  return (
    <section className="content">
      <div className="page-head">
        <div>
          <h1 className="page-title">Корзина</h1>
          <p className="page-sub">Удалённые документы можно восстановить или удалить безвозвратно</p>
        </div>
      </div>

      <div className="notice notice--warn" style={{ marginBottom: 12 }}>
        Безвозвратное удаление стирает карточку, версии и файлы с диска. Действие необратимо.
      </div>

      <div className="table-wrap">
        {isFetching && items.length === 0 ? (
          <SkeletonRows rows={5} />
        ) : items.length === 0 ? (
          <EmptyState title="Корзина пуста" />
        ) : (
          <table className="data">
            <caption className="sr-only">Удалённые документы</caption>
            <thead>
              <tr>
                <th scope="col">Рег. номер</th>
                <th scope="col">Наименование</th>
                <th scope="col">Состояние</th>
                <th scope="col">Обновлён</th>
                <th scope="col">Действия</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td className="cell-reg">{item.regNumber || <span className="muted">без номера</span>}</td>
                  <td className="cell-title"><b>{item.title}</b></td>
                  <td><ValidityStamp state={item.validityState} label={item.validityLabel} compact /></td>
                  <td className="mono">{formatDate(item.updatedAt ? item.updatedAt.slice(0, 10) : null)}</td>
                  <td>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <Button
                        size="s"
                        onClick={async () => {
                          await restore(item.id).unwrap();
                          toast('Документ восстановлен', 'success');
                        }}
                      >
                        Восстановить
                      </Button>
                      <Button
                        size="s"
                        variant="danger"
                        onClick={async () => {
                          const ok = await confirm({
                            title: 'Удалить безвозвратно?',
                            description: `Карточка ${item.regNumber || `«${item.title}»`} и её файлы будут стёрты.`,
                            confirmLabel: 'Удалить навсегда',
                            danger: true,
                            requireText: item.regNumber || item.title,
                          });
                          if (!ok) return;
                          await purge(item.id).unwrap();
                          toast('Документ удалён безвозвратно', 'success');
                        }}
                      >
                        Удалить навсегда
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
