import { Injectable } from '@nestjs/common';
import {
  ADDRESS_MAX_PER_ACCOUNT,
  type AddressView,
  type CreateAddressInput,
  type DeleteAddressInput,
  type UpdateAddressInput,
} from '@shopnetic/contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import type { Address } from '@shopnetic/db';

export function toAddressView(addr: Address): AddressView {
  return {
    id: addr.id,
    accountId: addr.accountId,
    fullName: addr.fullName,
    line1: addr.line1,
    line2: addr.line2,
    city: addr.city,
    state: addr.state as AddressView['state'],
    postalCode: addr.postalCode,
    phone: addr.phone,
    country: 'US',
    isDefault: addr.isDefault,
    createdAt: addr.createdAt.toISOString(),
    updatedAt: addr.updatedAt.toISOString(),
  };
}

@Injectable()
export class AddressService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(accountId: string): Promise<AddressView[]> {
    const rows = await this.prisma.address.findMany({
      where: { accountId, deletedAt: null },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });
    return rows.map(toAddressView);
  }

  async findById(accountId: string, id: string): Promise<AddressView | null> {
    const row = await this.prisma.address.findFirst({
      where: { id, accountId, deletedAt: null },
    });
    return row ? toAddressView(row) : null;
  }

  async create(
    accountId: string,
    input: CreateAddressInput,
    meta?: { ip?: string; correlationId?: string },
  ): Promise<AddressView> {
    const count = await this.prisma.address.count({
      where: { accountId, deletedAt: null },
    });

    if (count >= ADDRESS_MAX_PER_ACCOUNT) {
      throw new AppError('ADDRESS_LIMIT', 422, {
        detail: `Max live addresses limit (${ADDRESS_MAX_PER_ACCOUNT}) reached`,
      });
    }

    const created = await this.prisma.$transaction(async (tx) => {
      if (input.isDefault) {
        await tx.address.updateMany({
          where: { accountId, deletedAt: null, isDefault: true },
          data: { isDefault: false },
        });
      }

      return tx.address.create({
        data: {
          accountId,
          fullName: input.fullName,
          line1: input.line1,
          line2: input.line2 ?? null,
          city: input.city,
          state: input.state,
          postalCode: input.postalCode,
          phone: input.phone ?? null,
          country: 'US',
          isDefault: input.isDefault ?? false,
        },
      });
    });

    await this.audit.record({
      actorAccountId: accountId,
      action: 'identity.address_created',
      targetType: 'address',
      targetId: created.id,
      after: toAddressView(created),
      ...(meta?.ip ? { ip: meta.ip } : {}),
      ...(meta?.correlationId ? { correlationId: meta.correlationId } : {}),
    });

    return toAddressView(created);
  }

  async update(
    accountId: string,
    id: string,
    input: UpdateAddressInput,
    meta?: { ip?: string; correlationId?: string },
  ): Promise<AddressView> {
    const existing = await this.prisma.address.findFirst({
      where: { id, accountId, deletedAt: null },
    });

    if (!existing) {
      throw new AppError('ADDRESS_NOT_FOUND', 404, { detail: 'Address not found' });
    }

    if (existing.updatedAt.toISOString() !== input.expectedUpdatedAt) {
      throw AppError.conflict('CONFLICT', 'Address has been modified since it was loaded');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (input.isDefault === true) {
        await tx.address.updateMany({
          where: { accountId, deletedAt: null, isDefault: true, id: { not: id } },
          data: { isDefault: false },
        });
      }

      const { expectedUpdatedAt: _expectedUpdatedAt, ...data } = input;
      return tx.address.update({
        where: { id },
        data: {
          ...(data.fullName !== undefined ? { fullName: data.fullName } : {}),
          ...(data.line1 !== undefined ? { line1: data.line1 } : {}),
          ...(data.line2 !== undefined ? { line2: data.line2 } : {}),
          ...(data.city !== undefined ? { city: data.city } : {}),
          ...(data.state !== undefined ? { state: data.state } : {}),
          ...(data.postalCode !== undefined ? { postalCode: data.postalCode } : {}),
          ...(data.phone !== undefined ? { phone: data.phone } : {}),
          ...(data.isDefault !== undefined ? { isDefault: data.isDefault } : {}),
        },
      });
    });

    await this.audit.record({
      actorAccountId: accountId,
      action: 'identity.address_updated',
      targetType: 'address',
      targetId: updated.id,
      before: toAddressView(existing),
      after: toAddressView(updated),
      ...(meta?.ip ? { ip: meta.ip } : {}),
      ...(meta?.correlationId ? { correlationId: meta.correlationId } : {}),
    });

    return toAddressView(updated);
  }

  async delete(
    accountId: string,
    id: string,
    input: DeleteAddressInput,
    meta?: { ip?: string; correlationId?: string },
  ): Promise<void> {
    const existing = await this.prisma.address.findFirst({
      where: { id, accountId, deletedAt: null },
    });

    if (!existing) {
      throw new AppError('ADDRESS_NOT_FOUND', 404, { detail: 'Address not found' });
    }

    if (existing.updatedAt.toISOString() !== input.expectedUpdatedAt) {
      throw AppError.conflict('CONFLICT', 'Address has been modified since it was loaded');
    }

    const deleted = await this.prisma.address.update({
      where: { id },
      data: {
        deletedAt: new Date(),
        isDefault: false,
      },
    });

    await this.audit.record({
      actorAccountId: accountId,
      action: 'identity.address_deleted',
      targetType: 'address',
      targetId: deleted.id,
      before: toAddressView(existing),
      ...(meta?.ip ? { ip: meta.ip } : {}),
      ...(meta?.correlationId ? { correlationId: meta.correlationId } : {}),
    });
  }
}
