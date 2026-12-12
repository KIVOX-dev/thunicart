import { PageHeader } from '../../../components/PageHeader';
import { DuesManager } from '../../../components/dues/DuesManager';

export function DuesDesktop() {
  return <div><PageHeader title="Customer dues" description="Bills part-paid at the counter, collect the balance later, print receipts and see the due reports." /><DuesManager /></div>;
}
