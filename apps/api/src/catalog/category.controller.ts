import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { Permission, type Actor } from '@shopnetic/auth';
import {
  categoryListStatusSchema,
  createCategoryRequestSchema,
  moveCategoryRequestSchema,
  reorderCategoriesRequestSchema,
  updateCategoryRequestSchema,
  type Category,
  type CategoryMediaRules,
  type CreateCategoryRequest,
  type MoveCategoryRequest,
  type ReorderCategoriesRequest,
  type UpdateCategoryRequest,
} from '@shopnetic/contracts';
import { ok } from '../common/envelope.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { requestMeta as meta } from '../common/request-meta.js';
import { CategoryService } from './category.service.js';

const createBody = new ZodBodyPipe(createCategoryRequestSchema);
const updateBody = new ZodBodyPipe(updateCategoryRequestSchema);
const moveBody = new ZodBodyPipe(moveCategoryRequestSchema);
const reorderBody = new ZodBodyPipe(reorderCategoriesRequestSchema);

type Envelope<T> = { data: T; meta: { requestId: string } };

@Controller('admin/v1/categories')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.CATEGORY_MANAGE)
export class CategoryController {
  constructor(private readonly categories: CategoryService) {}

  @Get()
  async list(
    @Req() req: Request,
    @Query('parentId') parentId?: string,
    @Query('status') status?: string,
    @Query('q') q?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limitRaw?: string,
  ): Promise<{
    data: Category[];
    meta: { requestId: string; count: number; nextCursor?: string };
  }> {
    const opts: Parameters<CategoryService['list']>[0] = {
      status: categoryListStatusSchema.catch('active').parse(status ?? undefined),
    };
    if (parentId === 'null') opts.parentId = null;
    else if (parentId) opts.parentId = parentId;
    if (q) opts.q = q;
    if (cursor) opts.cursor = cursor;
    if (limitRaw) opts.limit = Number(limitRaw);

    const { categories, nextCursor } = await this.categories.list(opts);
    return ok(req, categories, {
      count: categories.length,
      ...(nextCursor ? { nextCursor } : {}),
    });
  }

  @Get(':id')
  async get(@Req() req: Request, @Param('id') id: string): Promise<Envelope<Category>> {
    return ok(req, await this.categories.get(id));
  }

  @Get(':id/media-rules')
  async getMediaRules(
    @Req() req: Request,
    @Param('id') id: string,
  ): Promise<Envelope<CategoryMediaRules>> {
    return ok(req, await this.categories.getResolvedMediaRules(id));
  }

  @Post()
  @HttpCode(201)
  async create(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(createBody) body: CreateCategoryRequest,
  ): Promise<Envelope<Category>> {
    return ok(req, await this.categories.create(body, actor, meta(req)));
  }

  @Patch(':id')
  async update(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body(updateBody) body: UpdateCategoryRequest,
  ): Promise<Envelope<Category>> {
    return ok(req, await this.categories.update(id, body, actor, meta(req)));
  }

  @Post(':id/move')
  async move(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body(moveBody) body: MoveCategoryRequest,
  ): Promise<Envelope<Category>> {
    return ok(req, await this.categories.move(id, body, actor, meta(req)));
  }

  @Post('reorder')
  async reorder(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(reorderBody) body: ReorderCategoriesRequest,
  ): Promise<Envelope<Category[]>> {
    return ok(req, await this.categories.reorder(body, actor, meta(req)));
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
  ): Promise<void> {
    await this.categories.remove(id, actor, meta(req));
  }

  @Post(':id/restore')
  async restore(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
  ): Promise<Envelope<Category>> {
    return ok(req, await this.categories.restore(id, actor, meta(req)));
  }
}
