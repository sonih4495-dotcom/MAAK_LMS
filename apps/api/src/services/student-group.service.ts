/**
 * Student groups / tracks (e.g. "JAVA", "PYTHON") within an institute.
 *
 * Institute admins create groups, assign students to groups, and attach courses to
 * groups as `isFree = true/false`. Combined with `settings.learning.catalogPricingMode`
 * and `group.onlyAssignedVisible`, this enables:
 *   - ALL_FREE: every course in the institute is free for signed-in students.
 *   - GROUP_BASED: students get their group's courses free (while others stay paid),
 *     and when `onlyAssignedVisible` is enabled on a group, only their group's
 *     courses are visible to them in the catalog.
 */
import type { AdminStudentGroup, AdminStudentGroupDetail } from "@open-lms/types";
import { sql } from "kysely";
import { requireArea, type Actor, type RequestMeta } from "../core/context";
import { withTransaction } from "../core/effects";
import { badRequest, conflict, notFound } from "../core/errors";
import { newId } from "../core/ids";
import { getTenantId } from "../core/tenant-context";
import { db, type Executor } from "../db/kysely";
import { audit } from "./audit.service";

export interface ViewerGroupPolicy {
  restrictCatalog: boolean;
  visibleCourseIds: Set<string>;
  freeCourseIds: Set<string>;
}

const EMPTY_POLICY: ViewerGroupPolicy = {
  restrictCatalog: false,
  visibleCourseIds: new Set(),
  freeCourseIds: new Set(),
};

export async function viewerGroupPolicy(viewer: Pick<Actor, "id" | "role"> | null | undefined, exec: Executor = db): Promise<ViewerGroupPolicy> {
  if (!viewer || viewer.role !== "LEARNER") return EMPTY_POLICY;
  const groups = await exec
    .selectFrom("user_student_groups as ug")
    .innerJoin("student_groups as g", "g.id", "ug.group_id")
    .select(["g.id", "g.only_assigned_visible"])
    .where("ug.user_id", "=", viewer.id)
    .execute();
  if (!groups.length) return EMPTY_POLICY;

  const groupIds = groups.map((g) => g.id);
  const restrictCatalog = groups.some((g) => g.only_assigned_visible);
  const links = await exec
    .selectFrom("student_group_courses")
    .select(["course_id", "is_free"])
    .where("group_id", "in", groupIds)
    .execute();

  const visibleCourseIds = new Set<string>();
  const freeCourseIds = new Set<string>();
  for (const l of links) {
    visibleCourseIds.add(l.course_id);
    if (l.is_free) freeCourseIds.add(l.course_id);
  }
  return { restrictCatalog, visibleCourseIds, freeCourseIds };
}

const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export async function listGroups(actor: Actor): Promise<AdminStudentGroup[]> {
  requireArea(actor, "learners");
  const groups = await db.selectFrom("student_groups").selectAll().orderBy("created_at", "desc").execute();
  if (!groups.length) return [];
  const ids = groups.map((g) => g.id);
  const [members, courses] = await Promise.all([
    db.selectFrom("user_student_groups").select(["group_id", sql<number>`count(*)::int`.as("n")]).where("group_id", "in", ids).groupBy("group_id").execute(),
    db.selectFrom("student_group_courses").select(["group_id", sql<number>`count(*)::int`.as("n")]).where("group_id", "in", ids).groupBy("group_id").execute(),
  ]);
  const mMap = new Map(members.map((m) => [m.group_id, m.n]));
  const cMap = new Map(courses.map((c) => [c.group_id, c.n]));
  return groups.map((g) => ({
    id: g.id,
    slug: String(g.slug),
    name: g.name,
    description: g.description,
    onlyAssignedVisible: g.only_assigned_visible,
    memberCount: mMap.get(g.id) ?? 0,
    courseCount: cMap.get(g.id) ?? 0,
    createdAt: g.created_at.toISOString(),
  }));
}

export async function getGroup(actor: Actor, id: string): Promise<AdminStudentGroupDetail> {
  requireArea(actor, "learners");
  const g = await db.selectFrom("student_groups").selectAll().where("id", "=", id).executeTakeFirst();
  if (!g) throw notFound("Student group not found", "GROUP_NOT_FOUND");
  const [courses, members] = await Promise.all([
    db
      .selectFrom("student_group_courses as gc")
      .innerJoin("courses as c", "c.id", "gc.course_id")
      .select(["c.id as courseId", "c.title", "c.slug", "gc.is_free as isFree"])
      .where("gc.group_id", "=", id)
      .orderBy("c.title")
      .execute(),
    db
      .selectFrom("user_student_groups as ug")
      .innerJoin("users as u", "u.id", "ug.user_id")
      .select(["u.id as userId", "u.email", "u.display_name as displayName", "u.username"])
      .where("ug.group_id", "=", id)
      .orderBy("u.display_name")
      .execute(),
  ]);
  return {
    id: g.id,
    slug: String(g.slug),
    name: g.name,
    description: g.description,
    onlyAssignedVisible: g.only_assigned_visible,
    memberCount: members.length,
    courseCount: courses.length,
    createdAt: g.created_at.toISOString(),
    courses: courses.map((c) => ({ ...c, slug: String(c.slug) })),
    members: members.map((m) => ({ ...m, email: String(m.email), username: String(m.username) })),
  };
}

export async function createGroup(
  actor: Actor,
  input: { slug: string; name: string; description?: string | null; onlyAssignedVisible?: boolean },
  meta: RequestMeta,
): Promise<AdminStudentGroupDetail> {
  requireArea(actor, "learners");
  const slug = input.slug.trim().toLowerCase();
  if (!SLUG_RE.test(slug) || slug.length < 2 || slug.length > 40) throw badRequest("Slug must be 2-40 lowercase letters, digits, or hyphens", "INVALID_SLUG");
  const id = newId();
  await withTransaction(async (trx) => {
    const taken = await trx.selectFrom("student_groups").select("id").where("slug", "=", slug).executeTakeFirst();
    if (taken) throw conflict("A group with this slug already exists", "SLUG_TAKEN");
    await trx
      .insertInto("student_groups")
      .values({
        id,
        tenant_id: getTenantId(),
        slug,
        name: input.name.trim(),
        description: input.description?.trim() || null,
        only_assigned_visible: input.onlyAssignedVisible ?? false,
      })
      .execute();
    await audit({ actorId: actor.id, action: "group.create", entityType: "student_group", entityId: id, ip: meta.ip, data: { slug, name: input.name } }, trx);
  });
  return getGroup(actor, id);
}

export async function updateGroup(
  actor: Actor,
  id: string,
  patch: { name?: string; description?: string | null; onlyAssignedVisible?: boolean },
  meta: RequestMeta,
): Promise<AdminStudentGroupDetail> {
  requireArea(actor, "learners");
  await withTransaction(async (trx) => {
    const existing = await trx.selectFrom("student_groups").select("id").where("id", "=", id).executeTakeFirst();
    if (!existing) throw notFound("Student group not found", "GROUP_NOT_FOUND");
    await trx
      .updateTable("student_groups")
      .set({
        ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
        ...(patch.description !== undefined ? { description: patch.description?.trim() || null } : {}),
        ...(patch.onlyAssignedVisible !== undefined ? { only_assigned_visible: patch.onlyAssignedVisible } : {}),
        updated_at: new Date(),
      })
      .where("id", "=", id)
      .execute();
    await audit({ actorId: actor.id, action: "group.update", entityType: "student_group", entityId: id, ip: meta.ip, data: patch as Record<string, unknown> }, trx);
  });
  return getGroup(actor, id);
}

export async function deleteGroup(actor: Actor, id: string, meta: RequestMeta): Promise<void> {
  requireArea(actor, "learners");
  await withTransaction(async (trx) => {
    const res = await trx.deleteFrom("student_groups").where("id", "=", id).executeTakeFirst();
    if (!Number(res.numDeletedRows)) throw notFound("Student group not found", "GROUP_NOT_FOUND");
    await audit({ actorId: actor.id, action: "group.delete", entityType: "student_group", entityId: id, ip: meta.ip }, trx);
  });
}

export async function setGroupCourses(
  actor: Actor,
  groupId: string,
  items: { courseId: string; isFree: boolean }[],
  meta: RequestMeta,
): Promise<AdminStudentGroupDetail> {
  requireArea(actor, "learners");
  await withTransaction(async (trx) => {
    const g = await trx.selectFrom("student_groups").select("id").where("id", "=", groupId).executeTakeFirst();
    if (!g) throw notFound("Student group not found", "GROUP_NOT_FOUND");
    await trx.deleteFrom("student_group_courses").where("group_id", "=", groupId).execute();
    const deduped = new Map(items.map((i) => [i.courseId, i.isFree]));
    if (deduped.size) {
      await trx
        .insertInto("student_group_courses")
        .values([...deduped.entries()].map(([courseId, isFree]) => ({ tenant_id: getTenantId(), group_id: groupId, course_id: courseId, is_free: isFree })))
        .execute();
    }
    await audit({ actorId: actor.id, action: "group.courses.set", entityType: "student_group", entityId: groupId, ip: meta.ip, data: { count: deduped.size } }, trx);
  });
  return getGroup(actor, groupId);
}

export async function setGroupMembers(actor: Actor, groupId: string, userIds: string[], meta: RequestMeta): Promise<AdminStudentGroupDetail> {
  requireArea(actor, "learners");
  await withTransaction(async (trx) => {
    const g = await trx.selectFrom("student_groups").select("id").where("id", "=", groupId).executeTakeFirst();
    if (!g) throw notFound("Student group not found", "GROUP_NOT_FOUND");
    await trx.deleteFrom("user_student_groups").where("group_id", "=", groupId).execute();
    const unique = [...new Set(userIds)];
    if (unique.length) {
      await trx
        .insertInto("user_student_groups")
        .values(unique.map((userId) => ({ tenant_id: getTenantId(), user_id: userId, group_id: groupId })))
        .execute();
    }
    await audit({ actorId: actor.id, action: "group.members.set", entityType: "student_group", entityId: groupId, ip: meta.ip, data: { count: unique.length } }, trx);
  });
  return getGroup(actor, groupId);
}

export async function setUserGroups(actor: Actor, userId: string, groupIds: string[], meta: RequestMeta): Promise<string[]> {
  requireArea(actor, "learners");
  await withTransaction(async (trx) => {
    const u = await trx.selectFrom("users").select("id").where("id", "=", userId).executeTakeFirst();
    if (!u) throw notFound("User not found", "USER_NOT_FOUND");
    await trx.deleteFrom("user_student_groups").where("user_id", "=", userId).execute();
    const unique = [...new Set(groupIds)];
    if (unique.length) {
      await trx
        .insertInto("user_student_groups")
        .values(unique.map((groupId) => ({ tenant_id: getTenantId(), user_id: userId, group_id: groupId })))
        .execute();
    }
    await audit({ actorId: actor.id, action: "user.groups.set", entityType: "user", entityId: userId, ip: meta.ip, data: { groupIds: unique } }, trx);
  });
  return [...new Set(groupIds)];
}
