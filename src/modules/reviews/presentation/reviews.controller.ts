import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import {
  AdminOnly,
  CurrentAdmin,
  CurrentUser,
  ReqMeta,
  UserOnly,
  type AdminPrincipal,
  type RequestMeta,
  type UserPrincipal,
} from '../../../shared/presentation/http/auth.decorators';
import { cursorQuerySchema, offsetQuerySchema, toPage } from '../../../shared/presentation/http/pagination';
import { UserPresenter } from '../../users/presentation/user.presenter';
import { ReviewUseCases } from '../application/review.use-cases';
import { ProviderReview, ReviewWithContext } from '../domain/review';

class CreateReviewDto extends createZodDto(
  z.object({
    rating: z.number().int().min(1).max(5),
    comment: z.string().trim().max(1000).nullish().transform((v) => v || null),
  }),
) {}
class CursorDto extends createZodDto(cursorQuerySchema) {}
class AdminListDto extends createZodDto(
  offsetQuerySchema.extend({
    providerId: z.uuid().optional(),
    rating: z.coerce.number().int().min(1).max(5).optional(),
    hidden: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  }),
) {}
class HideDto extends createZodDto(z.object({ reason: z.string().trim().min(5).max(1000) })) {}

export const presentReview = (r: ProviderReview) => ({
  id: r.id,
  jobId: r.jobId,
  rating: r.rating,
  comment: r.comment,
  hidden: r.hiddenAt !== null,
  createdAt: r.createdAt,
});

@ApiTags('Reviews')
@ApiBearerAuth()
@UserOnly()
@Controller()
export class ReviewsController {
  constructor(
    private readonly reviews: ReviewUseCases,
    private readonly users: UserPresenter,
  ) {}

  /** The job owner rates the assigned provider once the job is completed. */
  @Post('jobs/:id/review')
  @Throttle({ default: { limit: 20, ttl: 3_600_000 } })
  async create(@CurrentUser() me: UserPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() body: CreateReviewDto) {
    return presentReview(await this.reviews.create(me.userId, id, body));
  }

  /** A provider's visible reviews, newest first, with their rating summary. */
  @Get('providers/:userId/reviews')
  async list(@Param('userId', ParseUUIDPipe) userId: string, @Query() q: CursorDto) {
    const { summary, items } = await this.reviews.listForProvider(userId, q.cursor, q.limit);
    const page = toPage(items, q.limit);
    return {
      summary,
      ...page,
      items: page.items.map((r: ReviewWithContext) => ({
        id: r.id,
        rating: r.rating,
        comment: r.comment,
        jobTitle: r.jobTitle,
        reviewer: r.reviewer ? this.users.public(r.reviewer) : null,
        createdAt: r.createdAt,
      })),
    };
  }
}

@ApiTags('Admin / Reviews')
@ApiBearerAuth()
@AdminOnly('SUPER_ADMIN', 'ADMIN', 'MODERATOR')
@Controller('admin/reviews')
export class AdminReviewsController {
  constructor(private readonly reviews: ReviewUseCases) {}

  @Get()
  async list(@Query() q: AdminListDto) {
    const [items, total] = await this.reviews.adminList(q, (q.page - 1) * q.pageSize, q.pageSize);
    return {
      items: items.map((r) => ({ ...presentReview(r), providerId: r.providerId, reviewer: r.reviewer, jobTitle: r.jobTitle, hiddenReason: r.hiddenReason })),
      total,
      page: q.page,
      pageSize: q.pageSize,
    };
  }

  @Post(':id/hide')
  async hide(@CurrentAdmin() a: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() body: HideDto, @ReqMeta() m: RequestMeta) {
    return presentReview(await this.reviews.hide(a.adminId, id, body.reason, m));
  }

  @Post(':id/unhide')
  async unhide(@CurrentAdmin() a: AdminPrincipal, @Param('id', ParseUUIDPipe) id: string, @ReqMeta() m: RequestMeta) {
    return presentReview(await this.reviews.unhide(a.adminId, id, m));
  }
}
