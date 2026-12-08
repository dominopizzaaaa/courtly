'use client';

import Link from 'next/link';
import { Printer } from 'lucide-react';
import { Missing, orMissing } from '@/components/booking/missing';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, LoadError, Loading, PageHeader } from '@/components/ui/surface';
import type { OrderDetail, Receipt } from '@/lib/contract';
import { longDate } from '@/lib/money-text';
import { useApi } from '@/lib/use-api';
import { money, time } from '@/lib/utils';

export function ReceiptPage({ orderId }: { orderId: string }) {
  const order = useApi<OrderDetail | null>(`/me/orders/${orderId}`, { load: orMissing });
  const receipt = useApi<Receipt>(order.data?.receiptId ? `/me/receipts/${order.data.receiptId}` : null);
  const failed = order.error ? order : receipt.error ? receipt : null;
  if (failed) return <LoadError message={failed.error!} retry={failed.reload} />;
  if (!order.loading && !order.data) return <Missing what="payment" />;
  if (order.data && !order.data.receiptId) return <EmptyState title="No receipt here" action={<Button asChild variant="outline"><Link href={`/orders/${orderId}`}>See the purchase</Link></Button>}>Only payments made online have a Courtly receipt. For anything paid at the counter, ask the club.</EmptyState>;
  if (!receipt.data) return <Loading />;
  const { data } = receipt;
  const { timezone } = data.club;
  return <>
    <div className="print:hidden"><PageHeader title="Receipt" description={<Link href={`/orders/${orderId}`} className="tap font-semibold underline underline-offset-4">Back to the purchase</Link>}
      actions={<Button variant="outline" onClick={() => window.print()}><Printer size={18} aria-hidden />Print or save</Button>} /></div>
    <Card className="mx-auto max-w-2xl p-6 sm:p-10 print:border-0 print:p-0">
      <p className="text-sm text-muted">Payment receipt, not a tax invoice</p>
      <h2 className="mt-1 text-2xl font-semibold tracking-tight">{data.merchant.name}</h2>
      <p className="mt-1 break-all text-sm">{data.number}</p>
      <p className="text-sm text-muted">{longDate(data.issuedAt, timezone)}, {time(data.issuedAt, timezone)}</p>
      <p className="mt-6 text-3xl font-semibold tracking-tight">{money(data.amount, data.currency)}</p>
      {data.refundedAmount > 0 && <p className="mt-1 text-sm font-semibold">{money(data.refundedAmount, data.currency)} has been refunded</p>}
      {data.refundPending > 0 && <p className="mt-1 text-sm font-semibold">{money(data.refundPending, data.currency)} is on its way back</p>}
      <dl className="mt-6 divide-y divide-line border-y border-line text-sm">
        <Row label="For"><span className="font-semibold">{data.item.name}</span>{data.item.details.map(line => <span key={line} className="block">{line}</span>)}</Row>
        <Row label="Paid by">{data.purchaser.name}<span className="block break-all">{data.purchaser.email}</span></Row>
        <Row label="Paid to">{data.merchant.legalName}{data.merchant.registrationNumber && <span className="block">{data.merchant.registrationNumber}</span>}<span className="block">{data.merchant.supportAddress}</span><span className="block break-all">{data.merchant.supportEmail}</span></Row>
        <Row label="GST">{data.merchant.gstRegistrationNumber ? `Included in the price. GST number ${data.merchant.gstRegistrationNumber}, as stated by the club` : 'The club says it is not registered for GST'}</Row>
        <Row label="Cancelling">{data.cancellation.summary}</Row>
      </dl>
      <p className="mt-6 text-sm text-muted">The club sold this and received the payment. Courtly provides the booking site. For questions or refunds, contact the club.</p>
    </Card>
  </>;
}
const Row = ({ label, children }: { label: string; children: React.ReactNode }) => <div className="grid gap-1 py-3 sm:grid-cols-[7rem_1fr]"><dt className="text-muted">{label}</dt><dd>{children}</dd></div>;
