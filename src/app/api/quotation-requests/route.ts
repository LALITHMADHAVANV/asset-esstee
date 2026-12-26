import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import type { Document } from 'mongodb';
import { getDatabase, TenantError } from '@/lib/mongodb';
import { normalizeRole } from '@/lib/constants/roles';
import { isAccountsDepartment } from '@/lib/constants/departments';
import type { QuotationApprovalRequest, QuotationDigitalSignature } from '@/types/cmms';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const allowedMimeTypes = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);

type StoredQuotationRequest = QuotationApprovalRequest & Document & {
  company?: string;
  companySlug?: string;
};

const QUOTATION_VIEW_ROLES = new Set([
  'CEO',
  'ADMIN',
  'ASSET_MANAGER',
  'HEAD_MECHANIC_MANAGER',
  'SENIOR_MECHANIC',
  'SENIOR_ELECTRICIAN',
  'EDP_MANAGER',
  'MANAGER',
  'STORE_PERSON',
]);

const QUOTATION_SUBMIT_ROLES = new Set([
  'ADMIN',
  'ASSET_MANAGER',
  'HEAD_MECHANIC_MANAGER',
  'SENIOR_MECHANIC',
  'SENIOR_ELECTRICIAN',
  'EDP_MANAGER',
  'MANAGER',
  'STORE_PERSON',
]);

const QUOTATION_REVIEW_ROLES = new Set(['CEO', 'ADMIN', 'ASSET_MANAGER']);

function requireRole(role: string, allowed: Set<string>, department?: string | null) {
  if (allowed.has(normalizeRole(role))) return;
  if (allowed === QUOTATION_VIEW_ROLES && isAccountsDepartment(department, role)) return;
  throw new TenantError('You do not have permission to access quotation requests.', 403, 'FORBIDDEN');
}

function digitalSignatureSecret(): string {
  return (
    process.env.JWT_SECRET ||
    process.env.SESSION_SECRET ||
    'esstee_maintanence_production_jwt_secret_key_2026_super_secure'
  );
}

function fileSignatureMatches(mimeType: string, bytes: Uint8Array) {
  if (mimeType === 'application/pdf') {
    return bytes.length >= 5 && String.fromCharCode(...bytes.slice(0, 5)) === '%PDF-';
  }
  if (mimeType === 'image/jpeg') {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e &&
      bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  }
  if (mimeType === 'image/webp') {
    return bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' &&
      String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
  }
  return false;
}

function cleanRequest(request: StoredQuotationRequest) {
  const safeRequest = { ...request };
  delete safeRequest._id;
  delete safeRequest.quotationData;
  return safeRequest;
}

function errorResponse(error: unknown, action: string) {
  if (error instanceof TenantError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode });
  }
  console.error(`${action}:`, error);
  return NextResponse.json({ error: 'Quotation request service is unavailable. Please try again.' }, { status: 500 });
}

export async function GET(req: Request) {
  try {
    const db = await getDatabase(req);
    const role = db.sessionUser?.role;
    const department = db.sessionUser?.department;
    if (!role) throw new TenantError('Please sign in to view quotation requests.', 401, 'AUTH_REQUIRED');
    requireRole(role, QUOTATION_VIEW_ROLES, department);

    const collection = db.rawCollection<StoredQuotationRequest>('quotation_requests');
    const attachmentId = new URL(req.url).searchParams.get('attachment');
    const currentRole = normalizeRole(role);
    const canReview = ['CEO', 'ADMIN', 'ASSET_MANAGER'].includes(currentRole);
    const isAccounts = isAccountsDepartment(department, role);

    if (attachmentId) {
      const request = await collection.findOne({ id: attachmentId });
      const accountsCanView = isAccounts && request?.status === 'APPROVED_BY_CEO';
      if (!canReview && !accountsCanView && request?.requestedById !== db.sessionUser?.uid) {
        throw new TenantError('You do not have permission to view this quotation file.', 403, 'FORBIDDEN');
      }
      if (!request?.quotationData || !allowedMimeTypes.has(request.quotationMimeType)) {
        return NextResponse.json({ error: 'Quotation file not found.' }, { status: 404 });
      }
      const bytes = new Uint8Array(Buffer.from(request.quotationData, 'base64'));
      const safeName = request.quotationName.replace(/[^\w.-]/g, '_').slice(0, 180) || 'quotation';
      return new NextResponse(bytes, {
        headers: {
          'Content-Type': request.quotationMimeType,
          'Content-Disposition': `inline; filename="${safeName}"`,
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    const filter = canReview
      ? {}
      : isAccounts
        ? { status: 'APPROVED_BY_CEO' as const }
        : { requestedById: db.sessionUser?.uid };

    const requests = await collection.find(filter)
      .sort({ requestedAt: -1 })
      .toArray();
    return NextResponse.json({ success: true, data: requests.map(cleanRequest) });
  } catch (error: unknown) {
    return errorResponse(error, 'Failed to load quotation requests');
  }
}

export async function POST(req: Request) {
  try {
    const db = await getDatabase(req);
    const sessionUser = db.sessionUser;
    if (!sessionUser) throw new TenantError('Please sign in to submit a quotation request.', 401, 'AUTH_REQUIRED');
    if (
      !['ADMIN', 'ASSET_MANAGER', 'HEAD_MECHANIC_MANAGER'].includes(normalizeRole(sessionUser.role)) &&
      isAccountsDepartment(sessionUser.department, sessionUser.role)
    ) {
      throw new TenantError('Accounts department only views approved quotations.', 403, 'FORBIDDEN');
    }
    requireRole(sessionUser.role, QUOTATION_SUBMIT_ROLES);

    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      return NextResponse.json({ error: 'Submit the request and quotation using the provided form.' }, { status: 400 });
    }
    const file = form.get('quotation');
    if (!(file instanceof File)) return NextResponse.json({ error: 'Choose a quotation file to submit.' }, { status: 400 });
    if (file.size < 1 || file.size > MAX_FILE_SIZE) {
      return NextResponse.json({ error: 'Quotation must be a non-empty PDF or image up to 5 MB.' }, { status: 400 });
    }
    const mimeType = file.type.toLowerCase();
    if (!allowedMimeTypes.has(mimeType)) {
      return NextResponse.json({ error: 'Upload a PDF, JPG, PNG, or WEBP quotation.' }, { status: 400 });
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!fileSignatureMatches(mimeType, bytes)) {
      return NextResponse.json({ error: 'The uploaded file does not match its PDF or image type.' }, { status: 400 });
    }
    const submittedAssetIds = form.getAll('assetIds');
    const submittedAssetId = form.get('assetId');
    if (submittedAssetIds.some((value) => typeof value !== 'string') || (submittedAssetId !== null && typeof submittedAssetId !== 'string')) {
      return NextResponse.json({ error: 'Choose a valid asset ID.' }, { status: 400 });
    }
    const assetIds = [...new Set([
      ...submittedAssetIds.filter((value): value is string => typeof value === 'string'),
      ...(typeof submittedAssetId === 'string' ? [submittedAssetId] : []),
    ].map((id) => id.trim()).filter(Boolean))];
    if (assetIds.length > 50 || assetIds.some((id) => id.length > 100)) {
      return NextResponse.json({ error: 'Choose up to 50 valid asset IDs.' }, { status: 400 });
    }
    const submittedRemark = form.get('remark');
    if (submittedRemark !== null && typeof submittedRemark !== 'string') {
      return NextResponse.json({ error: 'Enter a valid remark.' }, { status: 400 });
    }
    const remark = typeof submittedRemark === 'string' ? submittedRemark.trim() : '';
    if (remark.length > 1000) return NextResponse.json({ error: 'Remark must be 1000 characters or fewer.' }, { status: 400 });

    let machineMake: string | undefined;
    let machineType: string | undefined;
    if (assetIds.length) {
      const assets = await db.collection('machines').find({ id: { $in: assetIds } }).toArray();
      if (assets.length !== assetIds.length) return NextResponse.json({ error: 'One or more selected asset IDs were not found.' }, { status: 404 });
      const makes = [...new Set(assets.map((asset) => typeof asset.brand === 'string' ? asset.brand.trim() : '').filter(Boolean))];
      const types = [...new Set(assets.map((asset) => typeof asset.typeName === 'string' && asset.typeName.trim() ? asset.typeName.trim() : typeof asset.type === 'string' ? asset.type.trim() : '').filter(Boolean))];
      if (makes.length) machineMake = makes.join(', ');
      if (types.length) machineType = types.join(', ');
    }

    const request: StoredQuotationRequest = {
      id: crypto.randomUUID(),
      quotationName: file.name.replace(/[\\/\r\n"]/g, '_').slice(0, 180) || 'quotation',
      quotationMimeType: mimeType,
      quotationData: Buffer.from(bytes).toString('base64'),
      ...(assetIds.length ? { assetId: assetIds[0], assetIds } : {}),
      ...(machineMake ? { machineMake } : {}),
      ...(machineType ? { machineType } : {}),
      ...(remark ? { remark } : {}),
      status: 'PENDING_CEO_APPROVAL',
      requestedById: sessionUser.uid,
      requestedBy: sessionUser.name,
      requestedAt: new Date().toISOString(),
      company: db.companyName,
      companySlug: db.tenant,
    };

    const collection = db.rawCollection<StoredQuotationRequest>('quotation_requests');
    await collection.createIndex({ id: 1 }, { unique: true });
    await collection.insertOne(request);
    return NextResponse.json({ success: true, data: cleanRequest(request) }, { status: 201 });
  } catch (error: unknown) {
    return errorResponse(error, 'Failed to submit quotation request');
  }
}

export async function PATCH(req: Request) {
  try {
    const db = await getDatabase(req);
    const sessionUser = db.sessionUser;
    if (!sessionUser) throw new TenantError('Please sign in to update quotation requests.', 401, 'AUTH_REQUIRED');

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'The request body must be valid JSON.' }, { status: 400 });
    }
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      return NextResponse.json({ error: 'A valid request payload is required.' }, { status: 400 });
    }
    const bodyRecord = body as Record<string, unknown>;
    const id = typeof bodyRecord.id === 'string' ? bodyRecord.id.trim() : '';
    const action = typeof bodyRecord.action === 'string' ? bodyRecord.action.trim().toUpperCase() : '';
    const collection = db.rawCollection<StoredQuotationRequest>('quotation_requests');

    // Accounts Department receipt acknowledgment for already-approved quotations
    if (action === 'ACCOUNTS_ACKNOWLEDGE') {
      const currentRole = normalizeRole(sessionUser.role);
      const isAccounts = isAccountsDepartment(sessionUser.department, sessionUser.role);
      if (!isAccounts && !['ADMIN', 'ASSET_MANAGER'].includes(currentRole)) {
        throw new TenantError('Only Accounts Department or Admins can acknowledge approved quotations.', 403, 'FORBIDDEN');
      }
      if (!id) {
        return NextResponse.json({ error: 'Quotation request ID is required.' }, { status: 400 });
      }
      const accountsNote =
        typeof bodyRecord.accountsNote === 'string' ? bodyRecord.accountsNote.trim().slice(0, 500) : '';
      const nowIso = new Date().toISOString();
      const ackResult = await collection.updateOne(
        { id, status: 'APPROVED_BY_CEO' },
        {
          $set: {
            accountsReceivedBy: sessionUser.name,
            accountsReceivedById: sessionUser.uid,
            accountsReceivedAt: nowIso,
            ...(accountsNote ? { accountsNote } : {}),
            company: db.companyName,
            companySlug: db.tenant,
          },
        }
      );
      if (ackResult.matchedCount === 0) {
        return NextResponse.json(
          { error: 'Approved quotation not found or not yet approved by CEO/Admin.' },
          { status: 404 }
        );
      }
      return NextResponse.json({ success: true, message: 'Quotation marked as received by Accounts Department.' });
    }

    requireRole(sessionUser.role, QUOTATION_REVIEW_ROLES);

    const status = bodyRecord.status;
    const reviewNote = typeof bodyRecord.reviewNote === 'string' ? bodyRecord.reviewNote.trim().slice(0, 500) : '';
    if (!id || (status !== 'APPROVED_BY_CEO' && status !== 'REJECTED')) {
      return NextResponse.json({ error: 'A request ID and valid approval decision are required.' }, { status: 400 });
    }
    if (status === 'REJECTED' && !reviewNote) {
      return NextResponse.json({ error: 'Add a reason before rejecting this request.' }, { status: 400 });
    }

    const existingDoc = await collection.findOne(
      { id },
      { projection: { _id: 0, id: 1, status: 1, quotationName: 1, requestedById: 1 } }
    );
    if (!existingDoc) {
      return NextResponse.json({ error: 'Quotation request not found.' }, { status: 404 });
    }
    if (existingDoc.status !== 'PENDING_CEO_APPROVAL') {
      return NextResponse.json({ error: 'This request has already been reviewed.' }, { status: 409 });
    }

    const nowIso = new Date().toISOString();
    const signerRole = normalizeRole(sessionUser.role);
    let digitalSignature: QuotationDigitalSignature | undefined;

    if (status === 'APPROVED_BY_CEO') {
      const rawSigType = typeof bodyRecord.signatureType === 'string'
        ? bodyRecord.signatureType.trim().toUpperCase()
        : '';
      const rawSigText = typeof bodyRecord.signatureText === 'string'
        ? bodyRecord.signatureText.trim().slice(0, 120)
        : '';
      const rawSigImg = typeof bodyRecord.signatureImageData === 'string'
        ? bodyRecord.signatureImageData.trim()
        : '';

      const validImageData =
        rawSigImg.startsWith('data:image/png;base64,') && rawSigImg.length <= 260000
          ? rawSigImg
          : undefined;

      const signatureType: QuotationDigitalSignature['signatureType'] = validImageData
        ? 'DRAWN'
        : rawSigType === 'TYPED' && rawSigText
          ? 'TYPED'
          : 'VERIFIED_STAMP';

      const signatureId = `DSIG-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      const payloadToSign = `${id}|${existingDoc.quotationName}|${sessionUser.uid}|${nowIso}|${signatureId}`;
      const signatureHash = crypto
        .createHmac('sha256', digitalSignatureSecret())
        .update(payloadToSign)
        .digest('hex');

      digitalSignature = {
        signatureId,
        signedBy: sessionUser.name,
        signedById: sessionUser.uid,
        signedByRole: signerRole,
        signedAt: nowIso,
        signatureHash,
        signatureType,
        signatureText: rawSigText || sessionUser.name,
        ...(validImageData ? { signatureImageData: validImageData } : {}),
      };
    }

    const result = await collection.updateOne(
      { id, status: 'PENDING_CEO_APPROVAL' },
      {
        $set: {
          status,
          reviewNote,
          ...(status === 'APPROVED_BY_CEO'
            ? {
                approvedBy: sessionUser.name,
                approvedById: sessionUser.uid,
                approvedByRole: signerRole,
                approvedAt: nowIso,
                digitalSignature,
              }
            : {
                rejectedBy: sessionUser.name,
                rejectedById: sessionUser.uid,
                rejectedAt: nowIso,
              }),
          company: db.companyName,
          companySlug: db.tenant,
        },
      }
    );
    if (result.matchedCount === 0) {
      return NextResponse.json({ error: 'This request has already been reviewed.' }, { status: 409 });
    }

    if (status === 'APPROVED_BY_CEO' && digitalSignature) {
      await db
        .collection('notifications')
        .insertOne({
          id: `NOTIF-QUOT-${id}`,
          type: 'GENERAL',
          title: `Quotation Approved & Signed: ${existingDoc.quotationName}`,
          message: `Approved by ${sessionUser.name} (${signerRole}) • Signature ID: ${digitalSignature.signatureId}. Ready for Accounts processing.`,
          targetRole: 'MANAGER',
          targetDepartment: 'Accounts',
          senderName: sessionUser.name,
          createdAt: nowIso,
          acknowledged: false,
          company: db.companyName,
          companySlug: db.tenant,
          meta: {
            type: 'QUOTATION_APPROVED',
            quotationId: id,
            signatureId: digitalSignature.signatureId,
            url: `/${db.tenant}/dashboard/quotation-approvals`,
          },
        })
        .catch(() => {});
    }

    return NextResponse.json({
      success: true,
      digitalSignature,
      message: `Quotation request ${status === 'REJECTED' ? 'rejected' : 'approved with digital signature'}.`,
    });
  } catch (error: unknown) {
    return errorResponse(error, 'Failed to review quotation request');
  }
}
