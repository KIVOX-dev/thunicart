import { useState } from 'react';
import { Button, Modal, useToast } from '@thunikart/ui';
import { ApiError } from '../features/api/http';
import type { Customer } from '../features/catalog/types';
import { useDeleteCustomer } from '../features/catalog/use-parties';

/** Delete with a confirmation. The server refuses for a customer who has bills, receipts, orders or ledger entries. */
export function DeleteCustomerButton({ customer, big }: { customer: Customer; big?: boolean }) {
  const [open, setOpen] = useState(false);
  const del = useDeleteCustomer();
  const { toast } = useToast();
  const close = () => { setOpen(false); del.reset(); };
  const confirm = () => del.mutate(customer.id, { onSuccess: () => { toast('Customer deleted', 'success'); close(); } });
  return (
    <>
      <Button size={big ? undefined : 'sm'} variant="danger" className={big ? 'mt-2 min-h-11' : ''} block={big} onClick={() => setOpen(true)} aria-label={`Delete ${customer.name}`}>Delete</Button>
      <Modal open={open} onClose={close} title="Delete customer" footer={<><Button onClick={close}>Cancel</Button><Button variant="danger" loading={del.isPending} onClick={confirm}>Delete</Button></>}>
        <p className="text-sm">Delete <strong>{customer.name}</strong>{customer.mobile ? ` (${customer.mobile})` : ''}? This cannot be undone.</p>
        {del.isError && <p role="alert" className="mt-3 rounded border border-danger bg-danger-bg p-2 text-sm">{del.error instanceof ApiError ? del.error.friendly : 'Could not delete this customer.'}</p>}
      </Modal>
    </>
  );
}
