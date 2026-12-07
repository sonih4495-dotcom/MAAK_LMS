/** Admin endpoints for Student Groups / Tracks (e.g. JAVA, PYTHON) and member/course assignment. */
import type { Request, Response } from "express";
import { z } from "zod";
import { id, idParam, parse, text } from "../core/validate";
import { actorOf, meta } from "../middleware/http";
import * as groups from "../services/student-group.service";

const createBody = z
  .object({
    slug: z.string().trim().min(2).max(40).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "must be a lowercase slug"),
    name: text(80, 1),
    description: z.string().trim().max(300).nullable().optional(),
    onlyAssignedVisible: z.boolean().optional(),
  })
  .strict();

const patchBody = z
  .object({
    name: text(80, 1).optional(),
    description: z.string().trim().max(300).nullable().optional(),
    onlyAssignedVisible: z.boolean().optional(),
  })
  .strict();

const coursesBody = z
  .object({
    items: z.array(z.object({ courseId: id(), isFree: z.boolean() }).strict()).max(500),
  })
  .strict();

const membersBody = z
  .object({
    userIds: z.array(id()).max(5000),
  })
  .strict();

const userGroupsBody = z
  .object({
    groupIds: z.array(id()).max(100),
  })
  .strict();

export async function list(req: Request, res: Response) {
  res.json(await groups.listGroups(actorOf(req)));
}

export async function get(req: Request, res: Response) {
  res.json(await groups.getGroup(actorOf(req), parse(idParam, req.params).id));
}

export async function create(req: Request, res: Response) {
  res.status(201).json(await groups.createGroup(actorOf(req), parse(createBody, req.body), meta(req)));
}

export async function update(req: Request, res: Response) {
  res.json(await groups.updateGroup(actorOf(req), parse(idParam, req.params).id, parse(patchBody, req.body), meta(req)));
}

export async function remove(req: Request, res: Response) {
  await groups.deleteGroup(actorOf(req), parse(idParam, req.params).id, meta(req));
  res.status(204).end();
}

export async function setCourses(req: Request, res: Response) {
  const { items } = parse(coursesBody, req.body);
  res.json(await groups.setGroupCourses(actorOf(req), parse(idParam, req.params).id, items, meta(req)));
}

export async function setMembers(req: Request, res: Response) {
  const { userIds } = parse(membersBody, req.body);
  res.json(await groups.setGroupMembers(actorOf(req), parse(idParam, req.params).id, userIds, meta(req)));
}

export async function setUserGroups(req: Request, res: Response) {
  const { groupIds } = parse(userGroupsBody, req.body);
  res.json({ groupIds: await groups.setUserGroups(actorOf(req), parse(idParam, req.params).id, groupIds, meta(req)) });
}
