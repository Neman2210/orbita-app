import { Component, type ReactNode } from 'react';
import { Button, EmptyState } from '@/design';

interface Props {
  /** Что сломалось: «Раздел», «Виджет». */
  subject: string;
  children: ReactNode;
}

export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <EmptyState
        title={`${this.props.subject} не открылся`}
        text="Данные на месте. Обнови экран, а если не поможет, перезапусти приложение."
        action={<Button onClick={() => location.reload()}>Обновить экран</Button>}
      />
    );
  }
}
