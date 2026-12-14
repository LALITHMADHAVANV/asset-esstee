'use client';

import { PreLoginForm } from '@/app/login/PreLoginForm';

interface CompanyLoginFormProps {
  companySlug: string;
  companyName: string;
  description?: string;
}

export function CompanyLoginForm({
  companySlug,
  companyName,
  description,
}: CompanyLoginFormProps) {
  return (
    <PreLoginForm
      companySlug={companySlug}
      companyName={companyName}
      description={description}
    />
  );
}
