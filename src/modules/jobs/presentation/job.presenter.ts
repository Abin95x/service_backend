import { Injectable } from '@nestjs/common';
import { type Point, haversineKm } from '../../../shared/domain/geo';
import { formatAud } from '../../../shared/domain/value-objects';
import { UserPresenter } from '../../users/presentation/user.presenter';
import { ObjectStorage } from '../../storage/application/object-storage.port';
import { JobDetail, JobRequest, JobRequestWithProvider, JobSummary } from '../domain/job';

@Injectable()
export class JobPresenter {
  constructor(
    private readonly storage: ObjectStorage,
    private readonly users: UserPresenter,
  ) {}

  private budget(j: Pick<JobSummary, 'budgetCents' | 'budgetIncludesGst'>) {
    return j.budgetCents === null
      ? null
      : { cents: j.budgetCents, currency: 'AUD' as const, includesGst: j.budgetIncludesGst, display: formatAud(j.budgetCents, j.budgetIncludesGst) };
  }

  /** `from`: the searcher's position; adds `distanceKm` to the job's approximate point. */
  summary(j: JobSummary, from?: Point) {
    return {
      id: j.id,
      title: j.title,
      description: j.description,
      status: j.status,
      category: j.category,
      budget: this.budget(j),
      area: { suburb: j.suburb, state: j.state, postcode: j.postcode, approxLat: j.approxLat, approxLng: j.approxLng, radiusMetres: 1500 },
      images: j.images.map((i) => ({ id: i.id, url: this.storage.publicUrl(i.storageKey), width: i.width, height: i.height })),
      owner: this.users.public(j.owner),
      pendingRequestCount: j.requestCount,
      expiresAt: j.expiresAt,
      ...(from ? { distanceKm: Math.round(haversineKm(from, { lat: j.approxLat, lng: j.approxLng }) * 10) / 10 } : {}),
      createdAt: j.createdAt,
      updatedAt: j.updatedAt,
    };
  }

  /** `location` must already be filtered by JobRules.canSeeExactLocation. */
  detail(j: Omit<JobDetail, 'location'> & { location: JobDetail['location']; myRequest?: JobRequest | null }) {
    return {
      ...this.summary(j),
      assignedProvider: j.assignedProvider ? this.users.public(j.assignedProvider) : null,
      assignedAt: j.assignedAt,
      completedAt: j.completedAt,
      cancelledAt: j.cancelledAt,
      cancelReason: j.cancelReason,
      location: j.location,
      myRequest: j.myRequest ?? null,
    };
  }

  request(r: JobRequestWithProvider) {
    return {
      id: r.id,
      status: r.status,
      message: r.message,
      createdAt: r.createdAt,
      decidedAt: r.decidedAt,
      provider: {
        ...this.users.public(r.provider),
        bio: r.provider.bio,
        categories: r.provider.categories,
        completedJobs: r.provider.completedJobs,
        memberSince: r.provider.memberSince,
        rating: r.provider.rating,
      },
    };
  }
}
