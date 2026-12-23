import { publishDates } from './publish';
import { refreshList } from './search/search';

export async function prepare(): Promise<void> {
  await refreshList();
  // Отметки могли прийти с другого устройства, хотя список не менялся.
  await publishDates();
}
