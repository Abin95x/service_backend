import { Injectable } from '@nestjs/common';
import { CacheKeys, CacheTtl } from '../../../shared/infrastructure/cache/cache-keys';
import { CacheService } from '../../../shared/infrastructure/cache/cache.service';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import { Category, CategoryInput, CategoryRepository } from '../domain/category';

const select = { id: true, slug: true, name: true, icon: true, sortOrder: true, isActive: true, licenceRequiredStates: true } as const;
const orderBy = [{ sortOrder: 'asc' as const }, { name: 'asc' as const }];

@Injectable()
export class PrismaCategoryRepository extends CategoryRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {
    super();
  }

  // The table is small and rarely edited, so every read is served from one cached list.
  listAll(): Promise<Category[]> {
    return this.cache.wrap(CacheKeys.categories, CacheTtl.categories, () => this.prisma.db.category.findMany({ select, orderBy }));
  }

  async listActive(): Promise<Category[]> {
    return (await this.listAll()).filter((c) => c.isActive);
  }

  async findById(id: string) {
    return (await this.listAll()).find((c) => c.id === id) ?? null;
  }

  async findByIds(ids: string[]) {
    const wanted = new Set(ids);
    return (await this.listAll()).filter((c) => wanted.has(c.id));
  }

  async create(input: CategoryInput) {
    const category = await this.prisma.db.category.create({ data: input, select });
    await this.prisma.afterCommit(() => this.cache.del(CacheKeys.categories));
    return category;
  }

  async update(id: string, input: Partial<CategoryInput>) {
    const category = await this.prisma.db.category.update({ where: { id }, data: input, select });
    await this.prisma.afterCommit(() => this.cache.del(CacheKeys.categories));
    return category;
  }
}
