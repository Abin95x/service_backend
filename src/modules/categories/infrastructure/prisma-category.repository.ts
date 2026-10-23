import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import { Category, CategoryInput, CategoryRepository } from '../domain/category';

const select = { id: true, slug: true, name: true, icon: true, sortOrder: true, isActive: true, licenceRequiredStates: true } as const;
const orderBy = [{ sortOrder: 'asc' as const }, { name: 'asc' as const }];

@Injectable()
export class PrismaCategoryRepository extends CategoryRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  listActive(): Promise<Category[]> {
    return this.prisma.db.category.findMany({ where: { isActive: true }, select, orderBy });
  }

  listAll(): Promise<Category[]> {
    return this.prisma.db.category.findMany({ select, orderBy });
  }

  findById(id: string) {
    return this.prisma.db.category.findUnique({ where: { id }, select });
  }

  findByIds(ids: string[]) {
    return this.prisma.db.category.findMany({ where: { id: { in: ids } }, select });
  }

  create(input: CategoryInput) {
    return this.prisma.db.category.create({ data: input, select });
  }

  update(id: string, input: Partial<CategoryInput>) {
    return this.prisma.db.category.update({ where: { id }, data: input, select });
  }
}
