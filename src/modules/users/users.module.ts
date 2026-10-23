import { Global, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { LegalModule } from '../legal/legal.module';
import { ProfileUseCases } from './application/profile.use-cases';
import { AccountEraser } from './domain/account-eraser';
import { UserRepository } from './domain/user';
import { PrismaAccountEraser } from './infrastructure/prisma-account-eraser';
import { PrismaUserRepository } from './infrastructure/prisma-user.repository';
import { MeController } from './presentation/me.controller';
import { UserPresenter } from './presentation/user.presenter';

/** User lookups and presentation, needed by most modules (including auth). */
@Global()
@Module({
  providers: [UserPresenter, { provide: UserRepository, useClass: PrismaUserRepository }],
  exports: [UserRepository, UserPresenter],
})
export class UsersCoreModule {}

@Module({
  imports: [AuthModule, LegalModule],
  controllers: [MeController],
  providers: [ProfileUseCases, { provide: AccountEraser, useClass: PrismaAccountEraser }],
})
export class UsersModule {}
