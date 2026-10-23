import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { UnitOfWork } from '../../../shared/application/unit-of-work';
import { Errors } from '../../../shared/domain/errors';
import { AdminOnly, CurrentAdmin, Public, type AdminPrincipal } from '../../../shared/presentation/http/auth.decorators';
import { auState } from '../../../shared/presentation/http/schemas';
import { AuditLog } from '../../audit/application/audit-log.port';
import { CategoryRepository } from '../domain/category';

const categorySchema = z.object({
  slug: z.string().trim().regex(/^[a-z0-9-]{2,60}$/, 'lowercase letters, numbers and dashes'),
  name: z.string().trim().min(2).max(80),
  icon: z.string().trim().max(60).nullable().default(null),
  sortOrder: z.number().int().min(0).max(10_000).default(0),
  isActive: z.boolean().default(true),
  licenceRequiredStates: z.array(auState).max(8).default([]),
});
class CreateCategoryDto extends createZodDto(categorySchema) {}
class UpdateCategoryDto extends createZodDto(categorySchema.partial()) {}

@ApiTags('Categories')
@Controller('categories')
export class CategoriesController {
  constructor(private readonly categories: CategoryRepository) {}

  @Public()
  @Get()
  list() {
    return this.categories.listActive();
  }
}

@ApiTags('Admin / Categories')
@ApiBearerAuth()
@AdminOnly('SUPER_ADMIN', 'ADMIN')
@Controller('admin/categories')
export class AdminCategoriesController {
  constructor(
    private readonly categories: CategoryRepository,
    private readonly audit: AuditLog,
    private readonly uow: UnitOfWork,
  ) {}

  @Get()
  list() {
    return this.categories.listAll();
  }

  @Post()
  create(@CurrentAdmin() admin: AdminPrincipal, @Body() body: CreateCategoryDto) {
    return this.uow.run(async () => {
      const c = await this.categories.create(body);
      await this.audit.record({ adminId: admin.adminId, action: 'category.create', entityType: 'Category', entityId: c.id, after: c });
      return c;
    });
  }

  @Patch(':id')
  update(@CurrentAdmin() admin: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateCategoryDto) {
    return this.uow.run(async () => {
      const before = await this.categories.findById(id);
      if (!before) throw Errors.notFound('Category');
      const after = await this.categories.update(id, body);
      await this.audit.record({ adminId: admin.adminId, action: 'category.update', entityType: 'Category', entityId: id, before, after });
      return after;
    });
  }
}
