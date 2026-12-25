import { canonicalCompanySlug } from './companyIdentity';

export interface ParsedAssetScan {
  id: string;
  company: string;
  href: string;
  kind?: 'asset' | 'complaint';
}

function decodeOnce(raw: string): string {
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw.trim();
  }
}

function buildScanHref(id: string, company: string): string {
  return company
    ? `/${encodeURIComponent(company)}/scan/${encodeURIComponent(id)}`
    : `/scan/${encodeURIComponent(id)}`;
}

function buildComplaintHref(company: string): string {
  return company
    ? `/${encodeURIComponent(company)}/complaint`
    : '/complaint';
}

export function assetScanUrl(origin: string, id: string, company?: string): string {
  const slug = canonicalCompanySlug(
    company || (typeof window !== 'undefined' ? localStorage.getItem('cmms_active_company') : '')
  );
  if (!slug) throw new Error('Sign in before generating company asset QR codes.');
  return `${origin}/${slug}/scan/${encodeURIComponent(id)}`;
}

export function commonComplaintUrl(origin: string, company?: string): string {
  const slug = canonicalCompanySlug(
    company || (typeof window !== 'undefined' ? localStorage.getItem('cmms_active_company') : '')
  );
  if (!slug) throw new Error('Sign in before generating company complaint QR codes.');
  return `${origin}/${slug}/complaint`;
}

export function parseAssetScan(
  value: string,
  fallbackCompany?: string | null
): ParsedAssetScan | null {
  const trimmed = (value || '').trim();
  if (!trimmed) return null;

  const activeCompany = canonicalCompanySlug(
    fallbackCompany ||
      (typeof window !== 'undefined' ? localStorage.getItem('cmms_active_company') : '')
  );

  const parsePathAndSearch = (pathname: string, search: string): ParsedAssetScan | null => {
    const params = new URLSearchParams(search);
    const queryCompany = params.get('company');

    const complaintMatch = pathname.match(/^(?:\/([^/]+))?\/complaint\/?$/i);
    if (complaintMatch) {
      const company = canonicalCompanySlug(queryCompany || complaintMatch[1] || activeCompany);
      return {
        id: 'COMMON_COMPLAINT',
        company,
        href: buildComplaintHref(company),
        kind: 'complaint',
      };
    }

    const pathMatch = pathname.match(/^(?:\/([^/]+))?\/scan\/([^/]+)\/?$/i);

    if (pathMatch) {
      const id = decodeOnce(pathMatch[2]);
      if (!id) return null;
      const company = canonicalCompanySlug(queryCompany || pathMatch[1] || activeCompany);
      return { id, company, href: buildScanHref(id, company), kind: 'asset' };
    }

    const queryId = (params.get('id') || '').trim();
    if (queryId) {
      const company = canonicalCompanySlug(queryCompany || activeCompany);
      return { id: queryId, company, href: buildScanHref(queryId, company), kind: 'asset' };
    }

    return null;
  };

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      const parsed = parsePathAndSearch(url.pathname, url.search);
      if (parsed) return parsed;
    } catch {
      // Fall through to relative/query/raw parsing
    }
  }

  if (
    trimmed.startsWith('/') ||
    trimmed.startsWith('?') ||
    /\/scan\//i.test(trimmed) ||
    /\/complaint\b/i.test(trimmed) ||
    /(?:^|[?&])id=/i.test(trimmed)
  ) {
    const withoutHash = trimmed.split('#')[0];
    const qIdx = withoutHash.indexOf('?');
    const pathPart = qIdx >= 0 ? withoutHash.slice(0, qIdx) : withoutHash;
    const searchPart = qIdx >= 0 ? withoutHash.slice(qIdx) : '';
    const normalizedPath = pathPart && !pathPart.startsWith('/') ? `/${pathPart}` : pathPart;
    const parsed = parsePathAndSearch(normalizedPath, searchPart);
    if (parsed) return parsed;
  }

  const rawId = decodeOnce(trimmed);
  if (!rawId) return null;
  return {
    id: rawId,
    company: activeCompany,
    href: buildScanHref(rawId, activeCompany),
    kind: 'asset',
  };
}
