import { PageHeader } from '../../../components/PageHeader';
import { PricingManager } from '../../../components/pricing/PricingManager';

/** Selling price management: permanent, temporary, daily reset and scheduled prices, with the automatic reset dashboard. */
export function PricingDesktop() {
  return <div><PageHeader title="Selling price schedules" description="Temporary, daily reset and scheduled selling prices. They apply on the website and at the billing counter, and reset by themselves. MRP is never changed." /><PricingManager /></div>;
}
