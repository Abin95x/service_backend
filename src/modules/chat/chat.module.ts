import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ChatUseCases } from './application/chat.use-cases';
import { ChatRepository } from './domain/chat';
import { PrismaChatRepository } from './infrastructure/prisma-chat.repository';
import { ChatController } from './presentation/chat.controller';
import { ChatGateway } from './presentation/chat.gateway';

@Module({
  imports: [AuthModule],
  controllers: [ChatController],
  providers: [ChatUseCases, ChatGateway, { provide: ChatRepository, useClass: PrismaChatRepository }],
  exports: [ChatRepository, ChatUseCases],
})
export class ChatModule {}
