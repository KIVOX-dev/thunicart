import { PageHeader } from '../../../components/PageHeader';
import { BogoManager } from '../../../components/bogo/BogoManager';

/** Main admin: every BOGO offer, counter and online. */
export function BogoDesktop() {
  return <div><PageHeader title="BOGO Offers" description="Buy One Get One offers for the counter and the online store: create, schedule, track and report." /><BogoManager panel="main" /></div>;
}
