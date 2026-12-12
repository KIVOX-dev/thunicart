import { PageHeader } from '../../../components/PageHeader';
import { StockCosting } from '../../../components/costing/StockCosting';

export function CostingDesktop() {
  return <div><PageHeader title="Stock costing" description="Add stock with GST, discounts and miscellaneous charges, and see exactly what each item cost." /><StockCosting /></div>;
}
