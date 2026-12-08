import { User, UserSettings, type PatchSettingsBody } from '@rise/shared/schemas';
import { pruneVotes } from '@rise/shared/report';
import type { z } from 'zod';
import { nowIso, type UserId } from './util';

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  timezone: string;
  settings_json: string;
  created_at: string;
}

const toUser = (r: UserRow): User =>
  User.parse({
    id: r.id,
    email: r.email,
    displayName: r.display_name,
    timezone: r.timezone,
    settings: JSON.parse(r.settings_json),
    createdAt: r.created_at,
  });

export async function getUser(userId: UserId, db: D1Database): Promise<User | null> {
  const row = await db
    .prepare('SELECT * FROM user WHERE id = ?1 /* scoped:user.id */')
    .bind(userId)
    .first<UserRow>();
  return row ? toUser(row) : null;
}

/** Provisioning only (T15 `seed:user`). There is no signup route. */
export async function createUser(
  userId: UserId,
  db: D1Database,
  input: { email: string; displayName: string; timezone?: string },
): Promise<User> {
  await db
    .prepare(
      'INSERT INTO user (id, email, display_name, timezone, settings_json, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6) /* scoped:user.id */',
    )
    .bind(
      userId,
      input.email,
      input.displayName,
      input.timezone ?? 'America/Chicago',
      JSON.stringify(UserSettings.parse({})),
      nowIso(),
    )
    .run();
  return (await getUser(userId, db)) as User;
}

export async function updateSettings(
  userId: UserId,
  db: D1Database,
  patch: z.infer<typeof PatchSettingsBody>,
): Promise<UserSettings | null> {
  const user = await getUser(userId, db);
  if (!user) return null;
  const defined: Record<string, unknown> = Object.fromEntries(
    Object.entries(patch).filter(([, v]) => v !== undefined),
  );
  if (patch.follow)
    defined['follow'] = { rules: patch.follow.rules, log: user.settings.follow.log };
  if (patch.monthlyReport) {
    const keep = Object.fromEntries(
      Object.entries(patch.monthlyReport).filter(([, v]) => v !== undefined),
    );
    if (patch.monthlyReport.votes) keep['votes'] = pruneVotes(patch.monthlyReport.votes);
    defined['monthlyReport'] = { ...user.settings.monthlyReport, ...keep };
  }
  if (patch.homeValue) {
    const keep = Object.fromEntries(
      Object.entries(patch.homeValue).filter(([, v]) => v !== undefined),
    );
    const cur = user.settings.homeValue;
    const moved = (['address', 'city', 'state', 'zip'] as const).some(
      (k) =>
        keep[k] !== undefined && String(keep[k]).toUpperCase() !== (cur[k] as string).toUpperCase(),
    );
    // A new address makes a held value for the old one meaningless.
    defined['homeValue'] = {
      ...user.settings.homeValue,
      ...keep,
      ...(moved ? { held: null } : {}),
    };
  }
  const settings = UserSettings.parse({ ...user.settings, ...defined });
  await db
    .prepare('UPDATE user SET settings_json = ?2 WHERE id = ?1 /* scoped:user.id */')
    .bind(userId, JSON.stringify(settings))
    .run();
  return settings;
}

/** The settings write as a statement, to commit in one batch with the change it goes with. */
export function updateSettingsStmt(
  userId: UserId,
  db: D1Database,
  settings: UserSettings,
): D1PreparedStatement {
  return db
    .prepare('UPDATE user SET settings_json = ?2 WHERE id = ?1 /* scoped:user.id */')
    .bind(userId, JSON.stringify(settings));
}
