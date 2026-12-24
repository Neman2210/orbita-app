import { KeyForm } from './KeyForm';
import { adapters } from './sources';

/** Настройки: ключи источников. */
export default function KeysSection() {
  return (
    <div>
      {adapters.map((adapter) => (
        <KeyForm key={adapter.id} adapter={adapter} />
      ))}
    </div>
  );
}
