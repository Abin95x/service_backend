import { Controller, Get, Module, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { APP_CONFIG, AppConfig } from '../../shared/config/app-config';
import { Errors } from '../../shared/domain/errors';
import { CacheService } from '../../shared/infrastructure/cache/cache.service';
import { UserOnly } from '../../shared/presentation/http/auth.decorators';
import { PlacesService } from './application/places.port';
import { CachedPlacesService, UPSTREAM_PLACES } from './infrastructure/cached-places.service';
import { GeoapifyPlacesService } from './infrastructure/geoapify-places.service';
import { GooglePlacesService } from './infrastructure/google-places.service';

const sessionToken = z.string().min(8).max(64);
class AutocompleteDto extends createZodDto(z.object({ input: z.string().trim().min(3).max(200), sessionToken })) {}
class DetailsQueryDto extends createZodDto(z.object({ sessionToken })) {}
class PlaceIdDto extends createZodDto(z.object({ placeId: z.string().min(10).max(300) })) {}

/**
 * Address search for job posting. Use one sessionToken (any random string) per
 * search: the autocomplete calls plus the final details call (Google bills per session; Geoapify ignores it).
 */
@ApiTags('Places')
@ApiBearerAuth()
@UserOnly()
@Controller('places')
export class PlacesController {
  constructor(private readonly places: PlacesService) {}

  @Get('autocomplete')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  autocomplete(@Query() q: AutocompleteDto) {
    return this.places.autocomplete(q.input, q.sessionToken);
  }

  @Get(':placeId')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async details(@Param() p: PlaceIdDto, @Query() q: DetailsQueryDto) {
    const address = await this.places.details(p.placeId, q.sessionToken);
    if (!address) throw Errors.unprocessable('ADDRESS_INCOMPLETE', 'Choose a more specific address');
    return address;
  }
}

@Module({
  controllers: [PlacesController],
  providers: [
    {
      provide: UPSTREAM_PLACES,
      inject: [APP_CONFIG, CacheService],
      useFactory: (config: AppConfig, cache: CacheService) =>
        config.PLACES_PROVIDER === 'google' ? new GooglePlacesService(config) : new GeoapifyPlacesService(config, cache),
    },
    { provide: PlacesService, useClass: CachedPlacesService },
  ],
})
export class PlacesModule {}
