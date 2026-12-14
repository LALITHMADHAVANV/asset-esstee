import { NextResponse } from 'next/server';
import { getDatabase, TenantError } from '@/lib/mongodb';
import { PPMSchedule } from '@/types/cmms';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(req: Request) {
  try {
    const db = await getDatabase(req);
    const ppm = await db.collection<PPMSchedule>('ppm_schedules').find({}).toArray();
    const cleanPpm = ppm.map(({ _id, ...p }: any) => ({
      ...p,
      company: p.company || db.companyName,
      companySlug: db.tenant,
    }));
    return NextResponse.json({ success: true, data: cleanPpm });
  } catch (err: unknown) {
    if (err instanceof TenantError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode });
    }
    console.error('Error fetching PPM schedules from MongoDB:', err);
    return NextResponse.json({ success: false, error: (err as any)?.message || 'Database error', data: [] }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const payload: PPMSchedule | PPMSchedule[] = await req.json();
    const items = Array.isArray(payload) ? payload : [payload];
    if (items.length === 0 || items.some((item) => !item?.id)) {
      return NextResponse.json({ error: 'PPM Schedule ID is required' }, { status: 400 });
    }

    const db = await getDatabase(req);
    const tagged = items.map((item) => ({
      ...item,
      company: db.companyName,
      companySlug: db.tenant,
    }));

    if (tagged.length === 1) {
      await db.collection('ppm_schedules').updateOne(
        { id: tagged[0].id },
        { $set: tagged[0] },
        { upsert: true }
      );
      return NextResponse.json({ success: true, message: `PPM schedule ${tagged[0].id} saved in ${db.companyName}` });
    }

    await db.collection('ppm_schedules').bulkWrite(
      tagged.map((item) => ({
        updateOne: {
          filter: { id: item.id },
          update: { $set: item },
          upsert: true,
        },
      }))
    );

    return NextResponse.json({
      success: true,
      count: tagged.length,
      message: `${tagged.length} PPM schedules saved in ${db.companyName}`,
    });
  } catch (err: unknown) {
    if (err instanceof TenantError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode });
    }
    console.error('Error saving PPM schedule in MongoDB:', err);
    return NextResponse.json({ error: (err as any)?.message || 'Failed to save PPM schedule' }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const { id, updates } = await req.json();
    if (!id || !updates) {
      return NextResponse.json({ error: 'PPM Schedule ID and updates are required' }, { status: 400 });
    }

    const db = await getDatabase(req);
    await db.collection('ppm_schedules').updateOne(
      { id },
      { $set: { ...updates, company: db.companyName, companySlug: db.tenant } },
      { upsert: true }
    );

    return NextResponse.json({ success: true, message: `PPM schedule ${id} updated in ${db.companyName}` });
  } catch (err: unknown) {
    if (err instanceof TenantError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode });
    }
    console.error('Error updating PPM schedule in MongoDB:', err);
    return NextResponse.json({ error: (err as any)?.message || 'Failed to update PPM schedule' }, { status: 500 });
  }
}
