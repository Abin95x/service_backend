import { formatAud } from '../../../shared/domain/value-objects';
import { JobPayment } from '../domain/payment';

export function presentPayment(p: JobPayment | null) {
  if (!p) return null;
  return {
    id: p.id,
    status: p.status,
    method: p.method,
    amount: { cents: p.amountCents, currency: p.currency, includesGst: p.includesGst, display: formatAud(p.amountCents, p.includesGst) },
    note: p.note,
    recordedById: p.recordedById,
    confirmedById: p.confirmedById,
    paidAt: p.paidAt,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}
