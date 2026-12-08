import { Injectable } from '@nestjs/common';
import type { PaymentStatus } from '../../../shared/domain/enums';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import { JobParties, JobPayment, PaymentAmount, PaymentRepository } from '../domain/payment';

const select = {
  id: true,
  jobId: true,
  payerId: true,
  payeeId: true,
  amountCents: true,
  currency: true,
  includesGst: true,
  method: true,
  status: true,
  note: true,
  recordedById: true,
  confirmedById: true,
  paidAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

const live = { status: { not: 'CANCELLED' as const }, isActive: true };

@Injectable()
export class PrismaPaymentRepository extends PaymentRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async jobParties(jobId: string): Promise<JobParties | null> {
    const j = await this.prisma.db.job.findUnique({
      where: { id: jobId },
      select: { id: true, title: true, status: true, ownerId: true, assignedProviderId: true, isActive: true },
    });
    if (!j || !j.isActive) return null;
    return { jobId: j.id, title: j.title, status: j.status, ownerId: j.ownerId, assignedProviderId: j.assignedProviderId };
  }

  findLiveForJob(jobId: string): Promise<JobPayment | null> {
    return this.prisma.db.jobPayment.findFirst({ where: { jobId, ...live }, select });
  }

  async savePending(job: JobParties, input: PaymentAmount, recordedById: string): Promise<JobPayment> {
    const existing = await this.prisma.db.jobPayment.findFirst({ where: { jobId: job.jobId, status: 'PENDING', isActive: true }, select: { id: true } });
    const data = { amountCents: input.amountCents, includesGst: input.includesGst, note: input.note, recordedById };
    if (existing) return this.prisma.db.jobPayment.update({ where: { id: existing.id }, data, select });
    return this.prisma.db.jobPayment.create({
      data: { ...data, jobId: job.jobId, payerId: job.ownerId, payeeId: job.assignedProviderId, method: 'MANUAL', status: 'PENDING' },
      select,
    });
  }

  async setStatusIf(id: string, from: PaymentStatus, to: PaymentStatus, data: { confirmedById: string | null; paidAt: Date | null }) {
    const res = await this.prisma.db.jobPayment.updateMany({ where: { id, status: from, isActive: true }, data: { status: to, ...data } });
    return res.count === 1;
  }

  async cancelPendingForJob(jobId: string) {
    const res = await this.prisma.db.jobPayment.updateMany({ where: { jobId, status: 'PENDING', isActive: true }, data: { status: 'CANCELLED' } });
    return res.count;
  }
}
