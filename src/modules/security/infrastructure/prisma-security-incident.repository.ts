import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import {
  IncidentUpdate,
  NewIncident,
  SecurityIncident,
  SecurityIncidentRepository,
} from '../domain/security-incident.repository';

@Injectable()
export class PrismaSecurityIncidentRepository extends SecurityIncidentRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  createDetached(input: NewIncident): Promise<SecurityIncident> {
    // Base client on purpose: the record survives a rollback of the caller's transaction.
    return this.prisma.client.securityIncident.create({
      data: { ...input, details: input.details as Prisma.InputJsonValue | undefined },
    });
  }

  findById(id: string) {
    return this.prisma.db.securityIncident.findUnique({ where: { id } });
  }

  async list(filter: { status?: SecurityIncident['status'] }, skip: number, take: number) {
    const where = filter.status ? { status: filter.status } : {};
    return Promise.all([
      this.prisma.db.securityIncident.findMany({ where, orderBy: { detectedAt: 'desc' }, skip, take }),
      this.prisma.db.securityIncident.count({ where }),
    ]);
  }

  update(id: string, data: IncidentUpdate) {
    return this.prisma.db.securityIncident.update({ where: { id }, data });
  }
}
