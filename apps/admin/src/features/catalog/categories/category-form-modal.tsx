'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Controller, useForm, type Path, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useTranslations } from 'next-intl';
import {
  aisleColorTokenSchema,
  categoryChain,
  isReservedSlug,
  resolveTaxCode,
  type Category,
} from '@shopnetic/contracts';
import {
  cn,
  Field,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from '@shopnetic/ui';
import { FormModal } from '@/components/crud/form-modal';
import { slugify, slugifyLive } from '@/lib/slugify';
import { AdminApiError } from '@/features/admin-api/client';
import { catalogErrorKey } from '@/features/catalog/error-copy';
import { TaxCodePicker, type InheritedTaxCode } from '@/features/catalog/tax/tax-code-picker';
import { createCategory, updateCategory } from './api';

/** zod messages are translation keys under the `catalog` namespace, resolved at render. */
const formSchema = z.object({
  parentId: z.string(),
  slug: z
    .string()
    .trim()
    .min(1, 'categories.form.err.required')
    .max(80, 'categories.form.err.slugLong')
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'categories.form.err.slugFormat')
    .refine((s) => !isReservedSlug(s), 'categories.form.err.slugReserved'),
  nameEn: z
    .string()
    .trim()
    .min(1, 'categories.form.err.required')
    .max(200, 'categories.form.err.nameLong'),
  position: z.coerce
    .number({ invalid_type_error: 'categories.form.err.positionNumber' })
    .int('categories.form.err.positionNumber')
    .min(0, 'categories.form.err.positionRange')
    .max(100_000, 'categories.form.err.positionRange'),
  isActive: z.boolean(),
  brandRequirement: z.enum(['required', 'optional', 'none']),
  minImages: z.coerce.number().int().min(0).max(50).optional(),
  maxImages: z.coerce.number().int().min(1).max(100).optional(),
  allowVideo: z.boolean(),
  requireSizeChart: z.boolean(),
  /** null = inherit from the parent (plan/33 TX-T3). */
  taxCode: z.string().nullable(),
  /** 'inherit' = null, 'allowed' = true, 'not_allowed' = false (plan/47 RT-T4). */
  changedMindReturns: z.enum(['inherit', 'allowed', 'not_allowed']),
  /** null = picked by the storefront from the name (plan/54 SR-T3). Top-level categories only. */
  colorToken: aisleColorTokenSchema.nullable(),
});
type FormValues = z.infer<typeof formSchema>;

const EMPTY: FormValues = {
  parentId: '',
  slug: '',
  nameEn: '',
  position: 0,
  isActive: true,
  brandRequirement: 'optional',
  minImages: 0,
  maxImages: 100,
  allowVideo: true,
  requireSizeChart: false,
  taxCode: null,
  changedMindReturns: 'inherit',
  colorToken: null,
};

/** A select item cannot have an empty value. */
const AUTO_COLOUR = 'auto';

/** API error code → the form field it belongs under. */
const FIELD_FOR_CODE: Record<string, Path<FormValues>> = {
  CATEGORY_NAME_TAKEN: 'nameEn',
  CATEGORY_SLUG_TAKEN: 'slug',
  CATEGORY_PARENT_INVALID: 'parentId',
  CATEGORY_PARENT_ARCHIVED: 'parentId',
  CATEGORY_CYCLE: 'parentId',
  TAX_CODE_UNKNOWN: 'taxCode',
};

const norm = (s: string): string => s.trim().toLowerCase();

/** collapse whitespace runs (incl. pasted newlines / tabs) to single spaces. */
const collapseWs = (s: string): string => s.replace(/\s+/g, ' ').trim();

export function CategoryFormModal({
  open,
  onOpenChange,
  mode,
  category,
  initialParentId,
  allCategories,
  restoreBlocked = false,
  onSaved,
  onDelete,
  onRestore,
  onConflict,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: 'create' | 'edit';
  category?: Category | undefined;
  /** Create mode only — pre-select this parent (still editable). */
  initialParentId?: string | undefined;
  allCategories: Category[];
  /** Edit mode, archived row — its parent is still archived, so Restore would fail. */
  restoreBlocked?: boolean;
  onSaved: (action: 'created' | 'updated', c: Category) => void;
  /** Edit mode only — close the modal, then run the list's delete / restore flow. */
  onDelete?: (c: Category) => void;
  onRestore?: (c: Category) => void;
  /** Edit mode — the save hit a 409 (row changed since it was opened). The list
   *  owner should close this modal, refetch, and tell the user to reopen. */
  onConflict?: () => void;
}) {
  const t = useTranslations('catalog');
  const [formError, setFormError] = useState<string | null>(null);
  /** false while the slug still mirrors the name (create form only). */
  const [slugTouched, setSlugTouched] = useState(false);

  // Live name/slug sets of the *other* categories, for up-front duplicate errors.
  const dupRef = useRef<{ names: Set<string>; slugs: Set<string> }>({
    names: new Set(),
    slugs: new Set(),
  });
  useEffect(() => {
    const names = new Set<string>();
    const slugs = new Set<string>();
    for (const c of allCategories) {
      if (c.id === category?.id) continue;
      names.add(norm(c.name['en'] ?? ''));
      slugs.add(norm(c.slug));
    }
    dupRef.current = { names, slugs };
  }, [allCategories, category]);

  // zod (shape/format) + a client-side duplicate check, so every offending field
  // shows its own error in one pass instead of one server round-trip at a time.
  const resolver = useMemo<Resolver<FormValues>>(
    () => async (values, ctx, opts) => {
      const res = await zodResolver(formSchema)(values, ctx, opts);
      const errors = { ...res.errors };
      const { names, slugs } = dupRef.current;
      const nm = norm(String(values.nameEn ?? ''));
      const sl = norm(String(values.slug ?? ''));
      if (!errors.nameEn && nm && names.has(nm)) {
        errors.nameEn = { type: 'duplicate', message: 'errors.categoryNameTaken' };
      }
      if (!errors.slug && sl && slugs.has(sl)) {
        errors.slug = { type: 'duplicate', message: 'errors.categorySlugTaken' };
      }
      return Object.keys(errors).length ? { values: {}, errors } : res;
    },
    [],
  );

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    setError,
    clearErrors,
    watch,
    control,
    formState: { errors, isDirty, dirtyFields, isSubmitting },
  } = useForm<FormValues>({ resolver, defaultValues: EMPTY });

  /** Resolve a field's error (zod message or server key) to display text. */
  const fieldError = (name: Path<FormValues>): string | undefined => {
    const msg = errors[name]?.message;
    return msg ? t(msg) : undefined;
  };

  useEffect(() => {
    if (!open) return;
    setFormError(null);
    setSlugTouched(mode === 'edit');
    if (mode === 'edit' && category) {
      reset({
        parentId: category.parentId ?? '',
        slug: category.slug,
        nameEn: category.name['en'] ?? '',
        position: category.position,
        isActive: category.isActive,
        brandRequirement: category.brandRequirement,
        minImages: category.mediaRules?.minImages ?? 0,
        maxImages: category.mediaRules?.maxImages ?? 100,
        allowVideo: category.mediaRules?.allowVideo ?? true,
        requireSizeChart: category.mediaRules?.requireSizeChart ?? false,
        taxCode: category.taxCode,
        changedMindReturns:
          category.changedMindReturnable === true
            ? 'allowed'
            : category.changedMindReturnable === false
              ? 'not_allowed'
              : 'inherit',
        colorToken: category.colorToken ?? null,
      });
    } else {
      reset({ ...EMPTY, parentId: initialParentId ?? '' });
    }
  }, [open, mode, category, initialParentId, reset]);

  // Create form: keep the slug in sync with the name until the user edits it.
  const nameEn = watch('nameEn');
  const slugValue = watch('slug');
  useEffect(() => {
    if (mode !== 'create' || slugTouched) return;
    setValue('slug', slugify(nameEn ?? ''), { shouldDirty: true });
  }, [nameEn, slugTouched, mode, setValue]);

  const parentOptions = useMemo(() => {
    if (mode === 'create' || !category) return allCategories;
    const selfPrefix = `${category.path}.`;
    return allCategories.filter((c) => c.id !== category.id && !c.path.startsWith(selfPrefix));
  }, [allCategories, mode, category]);

  // What applies when this category has no code of its own: the parent chain's (TX-T3).
  const parentIdValue = watch('parentId');
  const inheritedTax = useMemo<InheritedTaxCode>(() => {
    const byId = new Map(allCategories.map((c) => [c.id, c]));
    const r = resolveTaxCode(null, categoryChain(parentIdValue || null, byId));
    const from = r.categoryId ? byId.get(r.categoryId) : undefined;
    return {
      code: r.code,
      source: r.source === 'category' ? 'category' : 'default',
      categoryName: from ? (from.name['en'] ?? from.slug) : null,
    };
  }, [allCategories, parentIdValue]);

  const inheritedChangedMindReturnable = useMemo<boolean>(() => {
    const byId = new Map(allCategories.map((c) => [c.id, c]));
    const chain = categoryChain(parentIdValue || null, byId);
    let resolved = true;
    for (const c of chain) {
      if (c.changedMindReturnable !== null && c.changedMindReturnable !== undefined) {
        resolved = c.changedMindReturnable;
      }
    }
    return resolved;
  }, [allCategories, parentIdValue]);

  async function onSubmit(v: FormValues): Promise<void> {
    setFormError(null);
    clearErrors(); // drop any server errors from a previous attempt
    const name = { en: v.nameEn };
    const mediaRules = {
      minImages: v.minImages ?? 0,
      maxImages: v.maxImages ?? 100,
      allowVideo: v.allowVideo,
      requireSizeChart: v.requireSizeChart,
    };
    try {
      if (mode === 'create') {
        const c = await createCategory({
          slug: v.slug,
          name,
          parentId: v.parentId || null,
          position: v.position,
          isActive: v.isActive,
          brandRequirement: v.brandRequirement,
          mediaRules,
          ...(v.taxCode ? { taxCode: v.taxCode } : {}),
          ...(v.changedMindReturns !== 'inherit'
            ? { changedMindReturnable: v.changedMindReturns === 'allowed' }
            : {}),
          ...(v.colorToken && !v.parentId ? { colorToken: v.colorToken } : {}),
        });
        onSaved('created', c);
      } else if (category) {
        // Send only what changed — a no-op save must not write an audit event,
        // and a single-field edit must not trigger an unrelated path rewrite.
        const d = dirtyFields;
        if (!Object.keys(d).length) {
          onOpenChange(false);
          return;
        }
        const hasMediaRuleChanges =
          d.minImages || d.maxImages || d.allowVideo || d.requireSizeChart;
        const c = await updateCategory(category.id, {
          ...(d.slug ? { slug: v.slug } : {}),
          ...(d.nameEn ? { name } : {}),
          ...(d.position ? { position: v.position } : {}),
          ...(d.isActive ? { isActive: v.isActive } : {}),
          ...(d.brandRequirement ? { brandRequirement: v.brandRequirement } : {}),
          ...(d.parentId ? { parentId: v.parentId || null } : {}),
          ...(hasMediaRuleChanges ? { mediaRules } : {}),
          ...(d.taxCode ? { taxCode: v.taxCode } : {}),
          ...(d.changedMindReturns
            ? {
                changedMindReturnable:
                  v.changedMindReturns === 'inherit' ? null : v.changedMindReturns === 'allowed',
              }
            : {}),
          ...(d.colorToken ? { colorToken: v.colorToken } : {}),
          // guard against clobbering another admin's edit made since this form opened
          expectedUpdatedAt: category.updatedAt,
        });
        onSaved('updated', c);
      }
      onOpenChange(false);
    } catch (e) {
      const code = e instanceof AdminApiError ? e.code : undefined;
      if (code === 'CONFLICT' && onConflict) {
        onConflict(); // list owner closes this modal, refetches, and notifies
        return;
      }
      const field = code ? FIELD_FOR_CODE[code] : undefined;
      if (field) {
        setError(field, { type: 'server', message: catalogErrorKey(code) }, { shouldFocus: true });
      } else {
        setFormError(t(catalogErrorKey(code)));
      }
    }
  }

  // Text fields sanitise typed *and* pasted input in place: the slug is
  // live-slugified (blur trims a dangling "-"), the name has whitespace / pasted
  // newlines collapsed on blur. `e.currentTarget.value` is rewritten before RHF
  // reads the event, so validation, dirty tracking and the visible value agree.
  //
  // Declared in the same order the fields appear on screen (name, slug,
  // position) — RHF's default "focus the first invalid field" walks fields in
  // *registration* order, not JSX order, so a mismatch here silently sends
  // focus to the wrong field on a failed submit (CODING-RULES H4).
  const nameField = register('nameEn');
  const slugField = register('slug');
  // same principle for a non-negative number field: `-` can't ever be valid
  // here, so it's blocked/stripped the instant it's typed or pasted rather
  // than waiting for submit to reject it (CODING-RULES H4).
  const positionField = register('position');

  const archived = category?.archivedAt != null;
  // an archived category is view-only in the modal — you restore it, you don't
  // edit it (the API's `update` rejects a soft-deleted row anyway).
  const readOnly = archived;
  const slugChanged = mode === 'edit' && !errors.slug && slugValue !== category?.slug;
  const restoreDisabled = archived && restoreBlocked;
  const secondaryAction =
    mode === 'edit' && category && (archived ? onRestore : onDelete) ? (
      // a disabled <button> eats hover events — the tooltip sits on the wrapper.
      <span
        className={cn('inline-flex', restoreDisabled && 'cursor-not-allowed')}
        {...(restoreDisabled ? { title: t('errors.categoryParentArchived') } : {})}
      >
        <button
          type="button"
          disabled={restoreDisabled}
          onClick={() => {
            onOpenChange(false);
            (archived ? onRestore : onDelete)?.(category);
          }}
          className={cn(
            'rounded-md px-2.5 py-1.5 text-sm font-medium disabled:pointer-events-none disabled:opacity-50',
            archived
              ? 'text-primary hover:bg-primary/10'
              : 'text-destructive hover:bg-destructive/10',
          )}
        >
          {t(archived ? 'categories.restore' : 'categories.delete')}
        </button>
      </span>
    ) : undefined;

  return (
    <FormModal
      open={open}
      onOpenChange={onOpenChange}
      title={t(
        readOnly
          ? 'categories.form.viewTitle'
          : mode === 'create'
            ? 'categories.form.createTitle'
            : 'categories.form.editTitle',
      )}
      onSubmit={handleSubmit(onSubmit)}
      submitting={isSubmitting}
      submitLabel={t('categories.form.save')}
      {...(secondaryAction ? { secondaryAction } : {})}
      {...(readOnly ? { readOnly: true } : {})}
      dirty={isDirty}
    >
      <Field
        label={t('categories.form.parent')}
        htmlFor="cat-parent"
        error={fieldError('parentId')}
      >
        <Controller
          control={control}
          name="parentId"
          render={({ field }) => (
            <Select
              value={field.value || '__none__'}
              onValueChange={(v) => field.onChange(v === '__none__' ? '' : v)}
              disabled={readOnly}
            >
              <SelectTrigger id="cat-parent" invalid={Boolean(errors.parentId)}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">{t('categories.form.parentNone')}</SelectItem>
                {parentOptions.map((c) => {
                  const label = c.name['en'] ?? c.slug;
                  return (
                    <SelectItem
                      key={c.id}
                      value={c.id}
                      title={label}
                      style={{ paddingLeft: `${8 + Math.max(0, c.depth - 1) * 14}px` }}
                    >
                      {label}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          )}
        />
      </Field>

      <Field label={t('categories.form.name')} htmlFor="cat-name" error={fieldError('nameEn')}>
        <Input
          id="cat-name"
          maxLength={200}
          disabled={readOnly}
          invalid={Boolean(errors.nameEn)}
          {...nameField}
          onBlur={(e) => {
            e.currentTarget.value = collapseWs(e.currentTarget.value);
            void nameField.onChange(e);
            void nameField.onBlur(e);
          }}
        />
      </Field>

      <Field
        label={t('categories.form.slug')}
        htmlFor="cat-slug"
        hint={t('categories.form.slugHint')}
        error={fieldError('slug')}
      >
        <Input
          id="cat-slug"
          maxLength={80}
          disabled={readOnly}
          invalid={Boolean(errors.slug)}
          {...slugField}
          onChange={(e) => {
            e.currentTarget.value = slugifyLive(e.currentTarget.value);
            void slugField.onChange(e);
            setSlugTouched(true);
          }}
          onBlur={(e) => {
            e.currentTarget.value = slugify(e.currentTarget.value);
            void slugField.onChange(e);
            void slugField.onBlur(e);
          }}
        />
      </Field>
      {slugChanged && (
        <p className="-mt-2 text-xs text-warning">{t('categories.form.slugChangeWarning')}</p>
      )}

      <Field label={t('categories.form.position')} htmlFor="cat-pos" error={fieldError('position')}>
        <Input
          id="cat-pos"
          type="number"
          min={0}
          max={100_000}
          disabled={readOnly}
          invalid={Boolean(errors.position)}
          {...positionField}
          // `type="number"`'s DOM `.value` goes to "" the instant what's typed
          // isn't a fully-valid number (e.g. mid-way through "--1"), so an
          // onChange-only strip can't see (or fix) what's on screen at that
          // point — block the key itself instead, so a "-" is never entered
          // in the first place. onPaste covers pasted text the same way
          // (selectionStart/End aren't readable on a number input, so this
          // replaces the whole value rather than splicing at the cursor).
          onKeyDown={(e) => {
            if (e.key === '-') e.preventDefault();
          }}
          onPaste={(e) => {
            // always block the default paste — a clipboard string with zero
            // digits ("--", "--p") must not fall through to inserting itself
            // raw just because there was nothing to sanitize it *into*.
            e.preventDefault();
            const digits = e.clipboardData.getData('text').replace(/[^0-9]/g, '');
            if (!digits) return; // nothing valid pasted — leave the field as-is
            e.currentTarget.value = digits;
            void positionField.onChange(e);
          }}
          onChange={(e) => {
            // belt-and-suspenders for anything that lands outside a keystroke
            // or paste (drag-drop text, autofill, …)
            e.currentTarget.value = e.currentTarget.value.replace(/-/g, '');
            void positionField.onChange(e);
          }}
        />
      </Field>

      <label className="flex items-center gap-2 text-sm">
        <Controller
          name="isActive"
          control={control}
          render={({ field }) => (
            <Switch
              checked={field.value}
              onCheckedChange={field.onChange}
              onBlur={field.onBlur}
              disabled={readOnly}
              wrappedInLabel
            />
          )}
        />
        {t('categories.form.isActive')}
      </label>

      <Field
        label={t('categories.form.brandRequirement')}
        htmlFor="cat-brand"
        error={fieldError('brandRequirement')}
      >
        <Controller
          control={control}
          name="brandRequirement"
          render={({ field }) => (
            <Select value={field.value} onValueChange={field.onChange} disabled={readOnly}>
              <SelectTrigger id="cat-brand" invalid={Boolean(errors.brandRequirement)}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="optional">{t('categories.form.brandOptional')}</SelectItem>
                <SelectItem value="required">{t('categories.form.brandRequired')}</SelectItem>
                <SelectItem value="none">{t('categories.form.brandNone')}</SelectItem>
              </SelectContent>
            </Select>
          )}
        />
      </Field>

      <Field
        label={t('categories.form.taxCode')}
        htmlFor="cat-tax-code"
        error={fieldError('taxCode')}
      >
        <Controller
          control={control}
          name="taxCode"
          render={({ field }) => (
            <TaxCodePicker
              id="cat-tax-code"
              value={field.value}
              onChange={(code) => field.onChange(code)}
              inherited={inheritedTax}
              disabled={readOnly}
              invalid={Boolean(errors.taxCode)}
            />
          )}
        />
      </Field>

      <Field
        label={t('categories.form.changedMindReturns')}
        htmlFor="cat-changed-mind-returns"
        error={fieldError('changedMindReturns')}
      >
        <Controller
          control={control}
          name="changedMindReturns"
          render={({ field }) => (
            <Select
              value={field.value}
              onValueChange={(val) => field.onChange(val as 'inherit' | 'allowed' | 'not_allowed')}
              disabled={readOnly}
            >
              <SelectTrigger id="cat-changed-mind-returns">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="inherit">
                  {t('categories.form.changedMindInherit', {
                    inherited: inheritedChangedMindReturnable
                      ? t('categories.form.changedMindAllowed')
                      : t('categories.form.changedMindNotAllowed'),
                  })}
                </SelectItem>
                <SelectItem value="allowed">{t('categories.form.changedMindAllowed')}</SelectItem>
                <SelectItem value="not_allowed">
                  {t('categories.form.changedMindNotAllowed')}
                </SelectItem>
              </SelectContent>
            </Select>
          )}
        />
      </Field>

      {!parentIdValue && (
        <Field
          label={t('categories.form.color')}
          htmlFor="cat-color"
          hint={t('categories.form.colorHint')}
        >
          <Controller
            control={control}
            name="colorToken"
            render={({ field }) => (
              <Select
                value={field.value ?? AUTO_COLOUR}
                onValueChange={(v) =>
                  field.onChange(aisleColorTokenSchema.safeParse(v).data ?? null)
                }
                disabled={readOnly}
              >
                <SelectTrigger id="cat-color">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={AUTO_COLOUR}>{t('categories.form.colors.auto')}</SelectItem>
                  {aisleColorTokenSchema.options.map((token) => (
                    <SelectItem key={token} value={token}>
                      {t(`categories.form.colors.${token}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </Field>
      )}

      <div className="border-t border-border/80 pt-3 space-y-3">
        <div>
          <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {t('categories.form.mediaRulesTitle')}
          </h4>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            {t('categories.form.mediaRulesDesc')}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field
            label={t('categories.form.minImages')}
            htmlFor="cat-min-images"
            hint={t('categories.form.minImagesHint')}
          >
            <Input
              id="cat-min-images"
              type="number"
              min={0}
              max={50}
              disabled={readOnly}
              {...register('minImages', { valueAsNumber: true })}
            />
          </Field>

          <Field label={t('categories.form.maxImages')} htmlFor="cat-max-images">
            <Input
              id="cat-max-images"
              type="number"
              min={1}
              max={100}
              disabled={readOnly}
              {...register('maxImages', { valueAsNumber: true })}
            />
          </Field>
        </div>

        <div className="flex flex-col gap-2.5 pt-1">
          <label className="flex items-center gap-2 text-sm text-foreground cursor-pointer select-none">
            <Controller
              control={control}
              name="allowVideo"
              render={({ field }) => (
                <Switch
                  checked={field.value}
                  onCheckedChange={field.onChange}
                  disabled={readOnly}
                  wrappedInLabel
                />
              )}
            />
            <span>{t('categories.form.allowVideo')}</span>
          </label>

          <label className="flex items-center gap-2 text-sm text-foreground cursor-pointer select-none">
            <Controller
              control={control}
              name="requireSizeChart"
              render={({ field }) => (
                <Switch
                  checked={field.value}
                  onCheckedChange={field.onChange}
                  disabled={readOnly}
                  wrappedInLabel
                />
              )}
            />
            <span>{t('categories.form.requireSizeChart')}</span>
          </label>
        </div>
      </div>

      {formError !== null && <p className="text-sm text-destructive">{formError}</p>}
    </FormModal>
  );
}
