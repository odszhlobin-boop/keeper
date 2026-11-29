import { Link } from 'react-router-dom';
import { Button, EmptyState } from '../shared/ui';

export function NotFoundPage() {
  return (
    <section className="content">
      <EmptyState
        title="Страница не найдена"
        description="Проверьте адрес или вернитесь к реестру документов."
        action={<Link to="/"><Button variant="primary">К реестру</Button></Link>}
      />
    </section>
  );
}
