import { PageHeader } from '../../../components/PageHeader';
import { DuesManager } from '../../../components/dues/DuesManager';

export function DuesMobile() {
  return <div><PageHeader title="Customer dues" /><DuesManager /></div>;
}
