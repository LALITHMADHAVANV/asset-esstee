import { NextResponse } from 'next/server';
import { getDatabase, TenantError } from '@/lib/mongodb';
import { isUserAdmin } from '@/lib/constants/units';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export interface DepartmentRecord {
  id: string;
  name: string;
  badge?: string;
  description?: string;
  userCount?: number;
  kpi1Name?: string;
  kpi1Type?: string;
  kpi1Weight?: number;
  kpi2Name?: string;
  kpi2Type?: string;
  kpi2Weight?: number;
  kpi3Name?: string;
  kpi3Type?: string;
  kpi3Weight?: number;
  createdAt?: string;
  updatedAt?: string;
}

export async function GET(req: Request) {
  try {
    const db = await getDatabase(req);
    const docs = await db
      .collection<DepartmentRecord>('departments')
      .find({}, { projection: { _id: 0 } })
      .sort({ createdAt: -1 })
      .toArray();
    return NextResponse.json({ success: true, departments: docs });
  } catch (err: unknown) {
    if (err instanceof TenantError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode });
    }
    console.error('Error fetching departments:', err);
    return NextResponse.json({ error: 'Failed to load departments' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const db = await getDatabase(req);
    if (!db.sessionUser || !isUserAdmin(db.sessionUser.role)) {
      return NextResponse.json({ error: 'Administrator access required.' }, { status: 403 });
    }
    const body = (await req.json()) as Partial<DepartmentRecord>;
    const name = String(body.name || '').trim();
    if (!name) {
      return NextResponse.json({ error: 'Department name is required' }, { status: 400 });
    }

    const now = new Date().toISOString();
    const id = String(body.id || `dept-${Date.now()}`).trim();
    const doc: DepartmentRecord = {
      id,
      name,
      badge: body.badge ? String(body.badge).trim() : undefined,
      description: String(body.description || '').trim(),
      userCount: Number(body.userCount) || 0,
      kpi1Name: String(body.kpi1Name || 'Stage on time'),
      kpi1Type: String(body.kpi1Type || 'auto - on time'),
      kpi1Weight: Number(body.kpi1Weight) || 40,
      kpi2Name: String(body.kpi2Name || 'Stage completion'),
      kpi2Type: String(body.kpi2Type || 'auto - completion'),
      kpi2Weight: Number(body.kpi2Weight) || 30,
      kpi3Name: String(body.kpi3Name || 'Quality of work'),
      kpi3Type: String(body.kpi3Type || 'manual'),
      kpi3Weight: Number(body.kpi3Weight) || 30,
      createdAt: body.createdAt || now,
      updatedAt: now,
    };

    await db.collection('departments').updateOne(
      { id },
      { $set: doc },
      { upsert: true }
    );

    return NextResponse.json({ success: true, department: doc });
  } catch (err: unknown) {
    if (err instanceof TenantError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode });
    }
    console.error('Error saving department:', err);
    return NextResponse.json({ error: 'Failed to save department' }, { status: 500 });
  }
}

export async function PUT(req: Request) {
  try {
    const db = await getDatabase(req);
    if (!db.sessionUser || !isUserAdmin(db.sessionUser.role)) {
      return NextResponse.json({ error: 'Administrator access required.' }, { status: 403 });
    }
    const body = (await req.json()) as Partial<DepartmentRecord>;
    const id = String(body.id || '').trim();
    const name = String(body.name || '').trim();
    if (!id || !name) {
      return NextResponse.json({ error: 'Department id and name are required' }, { status: 400 });
    }

    const updateFields: Record<string, unknown> = {
      name,
      description: String(body.description || '').trim(),
      userCount: Number(body.userCount) || 0,
      kpi1Weight: Number(body.kpi1Weight) || 40,
      kpi2Weight: Number(body.kpi2Weight) || 30,
      kpi3Weight: Number(body.kpi3Weight) || 30,
      updatedAt: new Date().toISOString(),
    };
    if (body.badge !== undefined) updateFields.badge = body.badge;

    await db.collection('departments').updateOne({ id }, { $set: updateFields });
    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    if (err instanceof TenantError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode });
    }
    console.error('Error updating department:', err);
    return NextResponse.json({ error: 'Failed to update department' }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const db = await getDatabase(req);
    if (!db.sessionUser || !isUserAdmin(db.sessionUser.role)) {
      return NextResponse.json({ error: 'Administrator access required.' }, { status: 403 });
    }
    const url = new URL(req.url);
    const id = String(url.searchParams.get('id') || '').trim();
    if (!id) {
      return NextResponse.json({ error: 'Department id is required' }, { status: 400 });
    }
    await db.collection('departments').deleteOne({ id });
    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    if (err instanceof TenantError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode });
    }
    console.error('Error deleting department:', err);
    return NextResponse.json({ error: 'Failed to delete department' }, { status: 500 });
  }
}
