import { useLocation, useNavigate } from 'react-router';
import { WidgetGrid } from '@/app/widgets/WidgetGrid';
import { NewTaskDialog } from '../planner/NewTaskDialog';

export default function TodayPage() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <WidgetGrid />
      {/* «+» в виджете iPhone. */}
      {pathname === '/today/new' && <NewTaskDialog day="today" onClose={() => void navigate('/today', { replace: true })} />}
    </>
  );
}
