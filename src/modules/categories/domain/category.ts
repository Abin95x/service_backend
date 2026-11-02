import type { AustralianState } from '../../../shared/domain/enums';

export interface Category {
  id: string;
  slug: string;
  name: string;
  icon: string | null;
  sortOrder: number;
  isActive: boolean;
  licenceRequiredStates: AustralianState[];
}

export const requiresLicenceIn = (c: Pick<Category, 'licenceRequiredStates'>, state: string) =>
  (c.licenceRequiredStates as string[]).includes(state);

export type CategoryInput = Omit<Category, 'id'>;

export abstract class CategoryRepository {
  abstract listActive(): Promise<Category[]>;
  abstract listAll(): Promise<Category[]>;
  abstract findById(id: string): Promise<Category | null>;
  abstract findByIds(ids: string[]): Promise<Category[]>;
  abstract create(input: CategoryInput): Promise<Category>;
  abstract update(id: string, input: Partial<CategoryInput>): Promise<Category>;
}
