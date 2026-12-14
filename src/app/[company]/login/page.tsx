import { CompanyLoginForm } from './CompanyLoginForm';
import { canonicalCompanySlug } from '@/lib/companyIdentity';

interface PageProps {
  params: Promise<{ company: string }>;
}

export default async function CompanyLoginPage({ params }: PageProps) {
  const { company } = await params;
  const slug = canonicalCompanySlug(company) || 'esstee';
  const companyName = slug.charAt(0).toUpperCase() + slug.slice(1);

  return (
    <CompanyLoginForm
      companySlug={slug}
      companyName={companyName}
      description={`${companyName} Plant Maintenance & Asset Command`}
    />
  );
}
