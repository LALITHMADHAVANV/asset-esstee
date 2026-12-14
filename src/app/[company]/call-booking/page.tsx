import { OpenCallBookingView } from '@/components/scan/OpenCallBookingView';
import { canonicalCompanySlug } from '@/lib/companyIdentity';

interface PageProps {
  params: Promise<{ company: string }>;
}

export default async function CompanyCallBookingPage({ params }: PageProps) {
  const { company } = await params;
  const slug = canonicalCompanySlug(company) || 'esstee';
  return <OpenCallBookingView companySlug={slug} />;
}
