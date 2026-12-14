import { CompanyLoginForm } from '../../login/CompanyLoginForm';
import { canonicalCompanySlug } from '@/lib/companyIdentity';

interface PageProps {
  params: Promise<{ company: string; project: string }>;
}

export default async function CompanyProjectLoginPage({ params }: PageProps) {
  const { company, project } = await params;
  const slug = canonicalCompanySlug(company) || 'esstee';
  const companyName = slug.charAt(0).toUpperCase() + slug.slice(1);
  const projectLabel = decodeURIComponent(project || 'maintain').replace(/-/g, ' ');

  return (
    <CompanyLoginForm
      companySlug={slug}
      companyName={companyName}
      description={`${companyName} • ${projectLabel} Workspace`}
    />
  );
}
