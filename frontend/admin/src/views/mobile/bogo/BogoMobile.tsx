import { PageHeader } from '../../../components/PageHeader';
import { BogoManager } from '../../../components/bogo/BogoManager';

export function BogoMobile() {
  return <div><PageHeader title="BOGO Offers" /><BogoManager panel="main" /></div>;
}
