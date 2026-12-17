import { QueueTaskInput, TaskQuery } from "@/lib/contracts";
import { requireRole } from "@/lib/server/auth";
import { handle, json, parseBody, parseQuery } from "@/lib/server/http";
import { listTasks, queueTask } from "@/lib/server/linkedin-queue-service";

/** POST /api/linkedin/tasks (Reviewer or Admin): queues a connection request or an approved message for one contact. 201 with the task; 409 with a plain reason when it cannot be queued. */
export const POST = handle(async (req: Request) => {
  const ctx = await requireRole("reviewer");
  const input = await parseBody(req, QueueTaskInput);
  return json(await queueTask(ctx, input), 201);
});

/** GET /api/linkedin/tasks?state=active|finished|all (Reviewer or Admin): the organization's tasks, at most 200, with the full total. */
export const GET = handle(async (req: Request) => {
  const ctx = await requireRole("reviewer");
  const query = parseQuery(req, TaskQuery);
  return json(await listTasks(ctx, query));
});
