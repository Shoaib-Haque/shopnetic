import { Controller, Get, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { searchQueryRequestSchema, type SearchQueryResponse } from '@shopnetic/contracts';
import { ok } from '../common/envelope.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { SearchService } from './search.service.js';

const queryPipe = new ZodBodyPipe(searchQueryRequestSchema);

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
}
