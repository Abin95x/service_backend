import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { JOB_STATUSES } from '../../../shared/domain/enums';
import { Errors } from '../../../shared/domain/errors';
import { CurrentUser, ProviderOnly, UserOnly, type UserPrincipal } from '../../../shared/presentation/http/auth.decorators';
import { cursorQuerySchema, toPage } from '../../../shared/presentation/http/pagination';
import { audCents, latitude, longitude, postcode, region, suburb } from '../../../shared/presentation/http/schemas';
import { PaymentUseCases } from '../../payments/application/payment.use-cases';
import { presentPayment } from '../../payments/presentation/payment.presenter';
import { ReviewUseCases } from '../../reviews/application/review.use-cases';
import { presentReview } from '../../reviews/presentation/reviews.controller';
import { MAX_IMAGE_BYTES } from '../../storage/application/upload-processor';
import { UPLOAD_THROTTLE } from '../../users/presentation/me.controller';
import { JobRequestUseCases } from '../application/job-request.use-cases';
import { JobUseCases } from '../application/job.use-cases';
import { MAX_JOB_IMAGES } from '../domain/job';
import { browseJobsSchema } from './browse-jobs.schema';
import { JobPresenter } from './job.presenter';

const locationSchema = z.object({
  streetLine1: z.string().trim().min(3).max(200),
  streetLine2: z.string().trim().max(200).nullish().transform((v) => v ?? null),
  // Any country: Google doesn't always return a suburb or postcode.
  suburb: z.string().trim().max(80),
  state: region,
  postcode: postcode.or(z.literal('')),
  lat: latitude,
  lng: longitude,
  placeId: z.string().trim().max(300).nullish().transform((v) => v ?? null),
  accessNotes: z.string().trim().max(500).nullish().transform((v) => v ?? null),
});

const jobSchema = z.object({
  title: z.string().trim().min(5).max(120),
  description: z.string().trim().min(10).max(5000),
  categoryId: z.uuid(),
  budgetCents: audCents.nullable().default(null),
  budgetIncludesGst: z.boolean().default(true),
  location: locationSchema,
});

class CreateJobDto extends createZodDto(jobSchema) {}
class UpdateJobDto extends createZodDto(jobSchema.partial()) {}
class CancelJobDto extends createZodDto(z.object({ reason: z.string().trim().max(500).nullish().transform((v) => v ?? null) })) {}
class BrowseJobsDto extends createZodDto(browseJobsSchema) {}
class MyJobsDto extends createZodDto(cursorQuerySchema.extend({ status: z.enum(JOB_STATUSES).optional() })) {}
class RequestJobDto extends createZodDto(z.object({ message: z.string().trim().max(1000).nullish().transform((v) => v ?? null) })) {}
class CursorDto extends createZodDto(cursorQuerySchema) {}

@ApiTags('Jobs')
@ApiBearerAuth()
@UserOnly()
@Controller()
export class JobsController {
  constructor(
    private readonly jobs: JobUseCases,
    private readonly requests: JobRequestUseCases,
    private readonly presenter: JobPresenter,
    private readonly payments: PaymentUseCases,
    private readonly reviews: ReviewUseCases,
  ) {}

  // ----- Browse (verified providers) and view -----

  @Get('jobs')
  @ProviderOnly()
  async browse(@CurrentUser() me: UserPrincipal, @Query() q: BrowseJobsDto) {
    const rows = await this.jobs.browse(me.userId, q);
    const page = toPage(rows, q.limit);
    return { ...page, items: page.items.map((j) => this.presenter.summary(j, q.near)) };
  }

  @Get('jobs/:id')
  async get(@CurrentUser() me: UserPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    const job = await this.jobs.view(id, me.userId, me.isProvider);
    const isParty = job.ownerId === me.userId || job.assignedProviderId === me.userId;
    // Payment is private to the owner and the assigned provider.
    const payment = isParty ? presentPayment(await this.payments.forJob(id)) : null;
    // The owner sees their review of the provider (or whether they can still leave one).
    const ownerReview = job.ownerId === me.userId ? await this.reviews.forJobOwner(me.userId, id) : null;
    return {
      ...this.presenter.detail(job),
      payment,
      review: ownerReview?.review ? presentReview(ownerReview.review) : null,
      canReview: ownerReview?.canReview ?? false,
    };
  }

  // ----- Posting (user) -----

  @Post('jobs')
  @Throttle({ default: { limit: 20, ttl: 3_600_000 } })
  async create(@CurrentUser() me: UserPrincipal, @Body() body: CreateJobDto) {
    const job = await this.jobs.create(me.userId, body);
    return this.presenter.detail({ ...job, myRequest: null });
  }

  @Patch('jobs/:id')
  async update(@CurrentUser() me: UserPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateJobDto) {
    return this.presenter.detail(await this.jobs.update(me.userId, id, body));
  }

  @Post('jobs/:id/images')
  @Throttle(UPLOAD_THROTTLE)
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { files: { type: 'array', items: { type: 'string', format: 'binary' } } } } })
  @UseInterceptors(FilesInterceptor('files', MAX_JOB_IMAGES, { limits: { fileSize: MAX_IMAGE_BYTES } }))
  async addImages(@CurrentUser() me: UserPrincipal, @Param('id', ParseUUIDPipe) id: string, @UploadedFiles() files: Express.Multer.File[] = []) {
    if (!files.length) throw Errors.validation('FILE_REQUIRED', 'Attach one or more images in the "files" field');
    return this.presenter.detail(await this.jobs.addImages(me.userId, id, files));
  }

  @Delete('jobs/:id/images/:imageId')
  async removeImage(
    @CurrentUser() me: UserPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('imageId', ParseUUIDPipe) imageId: string,
  ) {
    return this.presenter.detail(await this.jobs.removeImage(me.userId, id, imageId));
  }

  @Post('jobs/:id/cancel')
  async cancel(@CurrentUser() me: UserPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() body: CancelJobDto) {
    return this.presenter.detail(await this.jobs.cancel(me.userId, id, body.reason));
  }

  @Post('jobs/:id/reopen')
  async reopen(@CurrentUser() me: UserPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.presenter.detail(await this.jobs.reopen(me.userId, id));
  }

  @Post('jobs/:id/complete')
  async complete(@CurrentUser() me: UserPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.presenter.detail(await this.jobs.complete(me.userId, id));
  }

  /** Dashboard counts for the owner's jobs, so the app never has to load every job to count them. */
  @Get('me/jobs/stats')
  myJobStats(@CurrentUser() me: UserPrincipal) {
    return this.jobs.ownerStats(me.userId);
  }

  @Get('me/jobs')
  async mine(@CurrentUser() me: UserPrincipal, @Query() q: MyJobsDto) {
    const page = toPage(await this.jobs.listMine(me.userId, q.status, q.cursor, q.limit), q.limit);
    return { ...page, items: page.items.map((j) => this.presenter.summary(j)) };
  }

  // ----- Requests -----

  @Get('jobs/:id/requests')
  async listRequests(@CurrentUser() me: UserPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    const rows = await this.requests.listForJob(me.userId, id);
    return rows.map((r) => this.presenter.request(r));
  }

  @ProviderOnly()
  @Post('jobs/:id/requests')
  @Throttle({ default: { limit: 30, ttl: 3_600_000 } })
  request(@CurrentUser() me: UserPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() body: RequestJobDto) {
    return this.requests.request(me.userId, id, body.message);
  }

  @Post('jobs/:id/requests/:requestId/approve')
  approve(
    @CurrentUser() me: UserPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('requestId', ParseUUIDPipe) requestId: string,
  ) {
    return this.requests.approve(me.userId, id, requestId);
  }

  @Post('jobs/:id/requests/:requestId/reject')
  @HttpCode(204)
  async reject(
    @CurrentUser() me: UserPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('requestId', ParseUUIDPipe) requestId: string,
  ) {
    await this.requests.reject(me.userId, id, requestId);
  }

  @ProviderOnly()
  @Post('job-requests/:requestId/withdraw')
  @HttpCode(204)
  async withdraw(@CurrentUser() me: UserPrincipal, @Param('requestId', ParseUUIDPipe) requestId: string) {
    await this.requests.withdraw(me.userId, requestId);
  }

  @ProviderOnly()
  @Get('me/job-requests')
  async myRequests(@CurrentUser() me: UserPrincipal, @Query() q: CursorDto) {
    const page = toPage(await this.requests.listMine(me.userId, q.cursor, q.limit), q.limit);
    return { ...page, items: page.items.map(({ job, ...r }) => ({ ...r, job: this.presenter.summary(job) })) };
  }

  @ProviderOnly()
  @Get('me/assigned-jobs')
  async assigned(@CurrentUser() me: UserPrincipal, @Query() q: MyJobsDto) {
    const page = toPage(await this.jobs.listAssigned(me.userId, q.status, q.cursor, q.limit), q.limit);
    return { ...page, items: page.items.map((j) => this.presenter.summary(j)) };
  }
}
