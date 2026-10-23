import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../../../shared/config/app-config';
import { Errors } from '../../../shared/domain/errors';
import { AbnDetails, AbnLookup } from '../application/abn-lookup.port';

interface AbrResponse {
  Abn: string;
  AbnStatus: string;
  EntityName: string;
  BusinessName?: string[];
  Gst: string | null;
  Message: string;
}

/**
 * ABN Lookup JSON service (https://abr.business.gov.au/json/).
 * The endpoint returns JSONP, so the callback wrapper is stripped before parsing.
 */
@Injectable()
export class AbrAbnLookup extends AbnLookup {
  private readonly logger = new Logger(AbrAbnLookup.name);
  private readonly guid: string;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    super();
    this.guid = config.ABN_LOOKUP_GUID;
  }

  async lookup(abn: string): Promise<AbnDetails | null> {
    const url = new URL('https://abr.business.gov.au/json/AbnDetails.aspx');
    url.searchParams.set('abn', abn);
    url.searchParams.set('callback', 'cb');
    url.searchParams.set('guid', this.guid);

    let text: string;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      text = await res.text();
    } catch (err) {
      this.logger.warn(`ABN Lookup unavailable: ${(err as Error).message}`);
      throw Errors.upstream('ABN_LOOKUP_UNAVAILABLE', 'We could not check your ABN right now. Please try again shortly.');
    }

    const body = parseJsonp(text);
    if (!body) throw Errors.upstream('ABN_LOOKUP_UNAVAILABLE', 'We could not check your ABN right now. Please try again shortly.');
    if (!body.Abn) {
      if (body.Message && /guid/i.test(body.Message)) {
        this.logger.error(`ABN Lookup rejected the GUID: ${body.Message}`);
        throw Errors.upstream('ABN_LOOKUP_UNAVAILABLE', 'ABN checking is temporarily unavailable.');
      }
      return null;
    }
    return {
      abn: body.Abn,
      status: body.AbnStatus,
      entityName: body.EntityName,
      businessNames: body.BusinessName ?? [],
      gstRegistered: Boolean(body.Gst),
      raw: body,
    };
  }
}

export function parseJsonp(text: string): AbrResponse | null {
  const m = text.trim().match(/^[\w$]+\(([\s\S]*)\);?$/);
  try {
    return JSON.parse(m ? m[1] : text) as AbrResponse;
  } catch {
    return null;
  }
}
