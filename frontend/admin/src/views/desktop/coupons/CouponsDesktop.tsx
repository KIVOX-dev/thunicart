import { PageHeader } from '../../../components/PageHeader';
import { CouponManager } from '../../../components/coupons/CouponManager';

/** Coupon codes for the online store and the counter: create, assign, track and report. */
export function CouponsDesktop() {
  return <div><PageHeader title="Coupon codes" description="General and personal coupons for the online store and the counter, with one shared usage count." /><CouponManager /></div>;
}
