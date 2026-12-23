import { useNavigate } from 'react-router';
import { Button } from '@/design';
import styles from './settings.module.css';

export default function ScreenSection() {
  const navigate = useNavigate();
  return (
    <div className={styles.screen}>
      <p>Меняй порядок и размер виджетов, скрывай лишние. На ПК и телефоне раскладка своя.</p>
      <Button onClick={() => void navigate('/today', { state: { edit: true } })}>Изменить экран</Button>
    </div>
  );
}
