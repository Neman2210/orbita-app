import { Suspense } from 'react';
import { ErrorBoundary } from '@/app/ErrorBoundary';
import { lazyComponent } from '@/app/lazy';
import { settingsSections } from '@/app/registry';
import { Card, PageHeader } from '@/design';
import styles from './settings.module.css';

const sections = settingsSections.map((section) => ({ ...section, Section: lazyComponent(section.load) }));

export default function SettingsPage() {
  return (
    <>
      <PageHeader title="Настройки" />
      <div className={styles.page}>
        {sections.map(({ id, title, icon, Section }) => (
          <Card key={id} icon={icon} caption={title} className={styles.section}>
            <ErrorBoundary subject="Раздел настроек">
              <Suspense fallback={null}>
                <Section />
              </Suspense>
            </ErrorBoundary>
          </Card>
        ))}
      </div>
    </>
  );
}
