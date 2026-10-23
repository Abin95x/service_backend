import { Global, Module } from '@nestjs/common';
import { CategoryRepository } from './domain/category';
import { PrismaCategoryRepository } from './infrastructure/prisma-category.repository';
import { AdminCategoriesController, CategoriesController } from './presentation/categories.controller';

@Global()
@Module({
  controllers: [CategoriesController, AdminCategoriesController],
  providers: [{ provide: CategoryRepository, useClass: PrismaCategoryRepository }],
  exports: [CategoryRepository],
})
export class CategoriesModule {}
