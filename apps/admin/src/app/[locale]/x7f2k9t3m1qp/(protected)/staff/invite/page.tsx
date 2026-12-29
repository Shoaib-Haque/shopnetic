import { setRequestLocale } from 'next-intl/server';
import { InviteStaffForm } from '@/features/staff-manage/components/invite-staff-form';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.pageTitles.staffInvite');

export default async function StaffInvitePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <InviteStaffForm />;
}
