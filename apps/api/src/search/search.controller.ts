import { Controller, Get, Header, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import {
  searchQueryRequestSchema,
  searchSuggestRequestSchema,
  type SearchQueryResponse,
  type SearchSuggestRequest,
  type SearchSuggestResponse,
} from '@shopnetic/contracts';
import { ok } from '../common/envelope.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { SearchService } from './search.service.js';

const queryPipe = new ZodBodyPipe(searchQueryRequestSchema);
const suggestPipe = new ZodBodyPipe(searchSuggestRequestSchema);

@Controller('catalog/v1/search')
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  @Get()
  async search(
    @Req() req: Request,
    @Query(queryPipe) query: ReturnType<typeof searchQueryRequestSchema.parse>,
  ): Promise<{ data: SearchQueryResponse; meta: { requestId: string } }> {
    const result = await this.searchService.search(query);
    return ok(req, result);
  }

  /**
   * Header autocomplete. Public and not per-user, so edge-cacheable for a
   * minute; the per-IP limit is generous because one typed word is ~1–3 calls
   * after the client's debounce.
   */
  @Get('suggest')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'catalog:suggest', limit: 600, windowSeconds: 60 })
  @Header('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300')
  async suggest(
    @Req() req: Request,
    @Query(suggestPipe) query: SearchSuggestRequest,
  ): Promise<{ data: SearchSuggestResponse; meta: { requestId: string } }> {
    const result = await this.searchService.suggest(query);
    return ok(req, result);
  }
}
