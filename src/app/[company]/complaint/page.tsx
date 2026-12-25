import { CommonComplaintPortal } from '@/components/scan/CommonComplaintPortal';

export default async function CompanyCommonComplaintPage({
  params,
}: {
  params: Promise<{ company: string }>;
}) {
  const { company } = await params;
  return <CommonComplaintPortal forcedCompanySlug={company} />;
}
