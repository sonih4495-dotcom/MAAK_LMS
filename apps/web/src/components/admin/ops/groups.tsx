"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { Badge, Button, Checkbox, Dialog, DialogContent, DialogTitle, EmptyState, Field, Input, Skeleton, Switch, toast } from "@open-lms/ui";
import type { AdminStudentGroup, AdminStudentGroupDetail } from "@open-lms/types";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { qk } from "@/lib/query-keys";
import { ErrorState } from "@/components/common/states";
import { AdminPage, AreaGate } from "../shell";

const groupsKey = qk.admin.list("groups", {});

export function AdminGroups() {
  return (
    <AreaGate area="learners">
      <GroupsInner />
    </AreaGate>
  );
}

function GroupsInner() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: groupsKey, queryFn: () => api().admin.groups() });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const remove = useMutation({
    mutationFn: (id: string) => api().admin.deleteGroup(id),
    onSuccess: (_res, id) => {
      void qc.invalidateQueries({ queryKey: groupsKey });
      if (selectedId === id) setSelectedId(null);
      toast.success({ title: "Group deleted" });
    },
  });

  return (
    <AdminPage
      title="Student groups"
      description="Assign learners to tracks (such as JAVA or Python) to control which courses are free or visible to them when Learning pricing mode is Group-based."
      actions={
        <Button size="sm" onClick={() => setCreating(true)} data-testid="groups-create">
          <Plus className="size-4" /> New group
        </Button>
      }
      testId="admin-groups"
    >
      {q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : !q.data ? (
        <div className="space-y-3"><Skeleton className="h-14" /><Skeleton className="h-14" /></div>
      ) : !q.data.length ? (
        <EmptyState title="No student groups yet" description="Create a group like JAVA to grant free access to Java courses or hide unrelated courses." />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
          <ul className="divide-y divide-border rounded-lg border border-border bg-card">
            {q.data.map((g: AdminStudentGroup) => (
              <li key={g.id} className="flex items-center justify-between gap-2 p-3">
                <button
                  type="button"
                  onClick={() => setSelectedId(g.id)}
                  className={`min-w-0 flex-1 text-left ${selectedId === g.id ? "font-semibold text-primary" : "text-foreground"}`}
                >
                  <p className="truncate">{g.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {g.slug} · {g.memberCount} students · {g.courseCount} courses
                  </p>
                  {g.onlyAssignedVisible ? <Badge tone="outline" className="mt-1">Exclusive catalog</Badge> : null}
                </button>
                <Button size="sm" variant="ghost" aria-label={`Delete ${g.name}`} onClick={() => remove.mutate(g.id)}>
                  <Trash2 className="size-4 text-muted-foreground" />
                </Button>
              </li>
            ))}
          </ul>
          {selectedId ? <GroupEditor id={selectedId} /> : <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Select a group to manage its courses and students.</div>}
        </div>
      )}

      <CreateGroupDialog
        open={creating}
        onOpenChange={setCreating}
        onCreated={(g) => {
          void qc.invalidateQueries({ queryKey: groupsKey });
          setSelectedId(g.id);
        }}
      />
    </AdminPage>
  );
}

function CreateGroupDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (v: boolean) => void; onCreated: (g: AdminStudentGroupDetail) => void }) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [exclusive, setExclusive] = useState(false);

  const create = useMutation({
    mutationFn: () => api().admin.createGroup({ name: name.trim(), slug: slug.trim().toLowerCase(), description: description.trim() || null, onlyAssignedVisible: exclusive }),
    onSuccess: (g) => {
      toast.success({ title: `Created ${g.name}` });
      setName("");
      setSlug("");
      setDescription("");
      setExclusive(false);
      onOpenChange(false);
      onCreated(g);
    },
    onError: (e) => toast.error({ title: errorMessage(e) }),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>New student group</DialogTitle>
        <form
          className="mt-4 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <Field label="Group name" htmlFor="grp-name">
            <Input
              id="grp-name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (!slug) setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""));
              }}
              placeholder="Java Track"
              required
            />
          </Field>
          <Field label="Slug" htmlFor="grp-slug">
            <Input id="grp-slug" value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="java" required />
          </Field>
          <Field label="Description" htmlFor="grp-desc" optional>
            <Input id="grp-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Students enrolled in the Java track" />
          </Field>
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-sm font-medium">Visible only assigned courses</p>
              <p className="text-xs text-muted-foreground">When enabled, students in this group only see courses assigned to their groups; all other courses are hidden.</p>
            </div>
            <Switch checked={exclusive} onCheckedChange={setExclusive} />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" loading={create.isPending}>Create group</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function GroupEditor({ id }: { id: string }) {
  const qc = useQueryClient();
  const detailKey = qk.admin.detail("groups", id);
  const q = useQuery({ queryKey: detailKey, queryFn: () => api().admin.group(id) });
  const coursesQ = useQuery({ queryKey: qk.admin.list("courses", { limit: 100 }), queryFn: () => api().authoring.courses.list({ limit: 100 }) });
  const learnersQ = useQuery({ queryKey: qk.admin.list("learners", { limit: 100 }), queryFn: () => api().admin.learners({ limit: 100 }) });

  const [exclusive, setExclusive] = useState(false);
  const [courseMap, setCourseMap] = useState<Map<string, boolean>>(new Map());
  const [memberIds, setMemberIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!q.data) return;
    setExclusive(q.data.onlyAssignedVisible);
    setCourseMap(new Map(q.data.courses.map((c) => [c.courseId, c.isFree])));
    setMemberIds(new Set(q.data.members.map((m) => m.userId)));
  }, [q.data]);

  const savePolicy = useMutation({
    mutationFn: async () => {
      await api().admin.updateGroup(id, { onlyAssignedVisible: exclusive });
      await api().admin.setGroupCourses(
        id,
        [...courseMap.entries()].map(([courseId, isFree]) => ({ courseId, isFree })),
      );
      await api().admin.setGroupMembers(id, [...memberIds]);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: groupsKey });
      void qc.invalidateQueries({ queryKey: detailKey });
      toast.success({ title: "Group saved" });
    },
  });

  if (q.isPending) return <Skeleton className="h-64" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;

  const toggleCourse = (courseId: string, checked: boolean) => {
    setCourseMap((prev) => {
      const next = new Map(prev);
      if (checked) next.set(courseId, true);
      else next.delete(courseId);
      return next;
    });
  };

  const toggleFree = (courseId: string, isFree: boolean) => {
    setCourseMap((prev) => {
      const next = new Map(prev);
      next.set(courseId, isFree);
      return next;
    });
  };

  const toggleMember = (userId: string, checked: boolean) => {
    setMemberIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(userId);
      else next.delete(userId);
      return next;
    });
  };

  return (
    <div className="space-y-6 rounded-lg border border-border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
        <div>
          <h3 className="font-display text-lg font-semibold">{q.data.name}</h3>
          <p className="text-xs text-muted-foreground">{q.data.description || q.data.slug}</p>
        </div>
        <Button size="sm" loading={savePolicy.isPending} onClick={() => savePolicy.mutate()} data-testid="group-save">
          Save changes
        </Button>
      </div>

      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium">Visible only assigned courses</p>
          <p className="text-xs text-muted-foreground">Hide all non-assigned courses from students in this group.</p>
        </div>
        <Switch checked={exclusive} onCheckedChange={setExclusive} />
      </div>

      <div className="space-y-2">
        <h4 className="text-sm font-medium">Assigned courses</h4>
        <div className="max-h-60 space-y-2 overflow-y-auto rounded-md border border-border p-3">
          {coursesQ.data?.items.map((c) => {
            const assigned = courseMap.has(c.id);
            const isFree = courseMap.get(c.id) ?? true;
            return (
              <div key={c.id} className="flex items-center justify-between gap-3 py-1">
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={assigned} onCheckedChange={(v) => toggleCourse(c.id, v === true)} />
                  <span>{c.title}</span>
                </label>
                {assigned ? (
                  <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Checkbox checked={isFree} onCheckedChange={(v) => toggleFree(c.id, v === true)} />
                    <span>Free for group</span>
                  </label>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>

      <div className="space-y-2">
        <h4 className="text-sm font-medium">Students in this group</h4>
        <div className="max-h-60 space-y-2 overflow-y-auto rounded-md border border-border p-3">
          {learnersQ.data?.items.map((u) => (
            <label key={u.id} className="flex items-center gap-2 py-1 text-sm">
              <Checkbox checked={memberIds.has(u.id)} onCheckedChange={(v) => toggleMember(u.id, v === true)} />
              <span>{u.displayName}</span>
              <span className="text-xs text-muted-foreground">({u.email})</span>
            </label>
          ))}
        </div>
      </div>
    </div>
  );
}
