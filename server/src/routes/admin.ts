import { Router } from "express";
import { z } from "zod";
import { DateTime } from "luxon";
import { prisma } from "../prisma";
import { config } from "../config";
import { sameMonthRange, toDateOnly, toJsDate, getIsoWeekRange } from "../utils/dates";
import { AuthenticatedRequest, authRequired, roleRequired } from "../middleware/auth";
import { Role, StepSubmissionSource } from "@prisma/client";
import { toCsv } from "../utils/csv";
import { normalizeEmail } from "../utils/email";

const router = Router();

router.use(authRequired, roleRequired(Role.ADMIN));

const challengeSchema = z.object({
  name: z.string().min(1),
  startDate: z.string().min(1),
  endDate: z.string().min(1),
  timezone: z.string().optional(),
  teamSize: z.number().int().min(2),
});

router.get("/challenges", async (_req, res) => {
  const challenges = await prisma.challenge.findMany({
    orderBy: { createdAt: "desc" },
  });
  res.json({ challenges });
});

router.post("/challenges", async (req, res) => {
  const parsed = challengeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid challenge payload" });
    return;
  }

  const tz = parsed.data.timezone ?? config.defaultChallengeTz;
  if (!sameMonthRange(parsed.data.startDate, parsed.data.endDate, tz)) {
    res.status(400).json({ error: "Challenge dates must be within the same month" });
    return;
  }

  const challenge = await prisma.challenge.create({
    data: {
      name: parsed.data.name,
      startDate: toJsDate(toDateOnly(parsed.data.startDate, tz)),
      endDate: toJsDate(toDateOnly(parsed.data.endDate, tz)),
      timezone: tz,
      teamSize: parsed.data.teamSize,
    },
  });

  res.json({ challenge });
});

router.patch("/challenges/:id/lock", async (req, res) => {
  const body = z.object({ locked: z.boolean() }).safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "Invalid lock payload" });
    return;
  }

  const challenge = await prisma.challenge.update({
    where: { id: req.params.id },
    data: { locked: body.data.locked },
  });

  await prisma.auditLog.create({
    data: {
      action: body.data.locked ? "challenge.lock" : "challenge.unlock",
      actorId: (req as AuthenticatedRequest).user?.id,
      challengeId: challenge.id,
    },
  });

  res.json({ challenge });
});

const participantsSchema = z
  .object({
    emails: z.array(z.string().email()).optional(),
    userIds: z.array(z.string()).optional(),
  })
  .refine((data) => (data.emails?.length ?? 0) + (data.userIds?.length ?? 0) > 0, {
    message: "Provide emails or userIds",
  });

router.post("/challenges/:id/participants", async (req, res) => {
  const parsed = participantsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid participants payload" });
    return;
  }

  const challenge = await prisma.challenge.findUnique({
    where: { id: req.params.id },
  });
  if (!challenge) {
    res.status(404).json({ error: "Challenge not found" });
    return;
  }

  const usersFromEmails = parsed.data.emails
    ? await Promise.all(
        [...new Set(parsed.data.emails.map(normalizeEmail))].map((email) =>
          prisma.user.upsert({
            where: { email },
            update: {},
            create: { email },
          })
        )
      )
    : [];

  const usersFromIds = parsed.data.userIds?.length
    ? await prisma.user.findMany({ where: { id: { in: parsed.data.userIds } } })
    : [];

  const userIds = [...usersFromEmails, ...usersFromIds].map((user) => user.id);

  await prisma.teamMember.createMany({
    data: userIds.map((userId) => ({
      userId,
      challengeId: challenge.id,
      teamId: null,
      isLeader: false,
    })),
    skipDuplicates: true,
  });

  await prisma.auditLog.create({
    data: {
      action: "participants.add",
      actorId: (req as AuthenticatedRequest).user?.id,
      challengeId: challenge.id,
      metadata: { count: userIds.length },
    },
  });

  res.json({ added: userIds.length });
});

const assignSchema = z.object({
  strategy: z.enum(["random", "snake"]).optional(),
});

router.post("/challenges/:id/assign-teams", async (req, res) => {
  const parsed = assignSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid assignment payload" });
    return;
  }

  const challenge = await prisma.challenge.findUnique({
    where: { id: req.params.id },
  });
  if (!challenge) {
    res.status(404).json({ error: "Challenge not found" });
    return;
  }

  const members = await prisma.teamMember.findMany({
    where: { challengeId: challenge.id },
    include: { user: true },
  });

  if (members.length === 0) {
    res.status(400).json({ error: "No participants to assign" });
    return;
  }

  if (members.length % challenge.teamSize !== 0) {
    res.status(400).json({ error: "Participants must divide evenly by team size" });
    return;
  }

  let orderedMembers = [...members];
  if (parsed.data.strategy === "snake") {
    const totals = await prisma.stepSubmission.groupBy({
      by: ["userId"],
      _sum: { steps: true },
    });
    const totalMap = new Map(totals.map((row) => [row.userId, row._sum.steps ?? 0]));
    orderedMembers.sort((a, b) => (totalMap.get(b.userId) ?? 0) - (totalMap.get(a.userId) ?? 0));
  } else {
    orderedMembers.sort(() => Math.random() - 0.5);
  }

  const teamCount = members.length / challenge.teamSize;
  const teamNames = Array.from({ length: teamCount }).map((_, idx) => {
    const letter = String.fromCharCode(65 + (idx % 26));
    return `Team ${letter}`;
  });

  const result = await prisma.$transaction(async (tx) => {
    await tx.teamMember.updateMany({
      where: { challengeId: challenge.id },
      data: { teamId: null, isLeader: false },
    });
    await tx.team.deleteMany({ where: { challengeId: challenge.id } });

    const teams = await Promise.all(
      teamNames.map((name) =>
        tx.team.create({ data: { name, challengeId: challenge.id } })
      )
    );

    const assignments: Array<{ memberId: string; teamId: string; isLeader: boolean }> = [];
    let direction = 1;
    let teamIndex = 0;
    orderedMembers.forEach((member) => {
      const team = teams[teamIndex];
      if (!team) return;
      assignments.push({
        memberId: member.id,
        teamId: team.id,
        isLeader: false,
      });
      teamIndex += direction;
      if (teamIndex === teamCount) {
        direction = -1;
        teamIndex = teamCount - 1;
      } else if (teamIndex < 0) {
        direction = 1;
        teamIndex = 0;
      }
    });

    await Promise.all(
      assignments.map((assignment) =>
        tx.teamMember.update({
          where: { id: assignment.memberId },
          data: { teamId: assignment.teamId, isLeader: assignment.isLeader },
        })
      )
    );

    for (const team of teams) {
      const leader = assignments.find((assignment) => assignment.teamId === team.id);
      if (leader) {
        await tx.teamMember.update({
          where: { id: leader.memberId },
          data: { isLeader: true },
        });
      }
    }

    return teams;
  });

  await prisma.auditLog.create({
    data: {
      action: "teams.assign",
      actorId: (req as AuthenticatedRequest).user?.id,
      challengeId: challenge.id,
      metadata: { strategy: parsed.data.strategy ?? "random" },
    },
  });

  res.json({ teams: result });
});

router.get("/submissions", async (req, res) => {
  const query = typeof req.query.query === "string" ? req.query.query : "";
  const challengeId = typeof req.query.challengeId === "string" ? req.query.challengeId : undefined;
  const where: Record<string, unknown> = {};
  if (challengeId) where.challengeId = challengeId;
  if (query) {
    where.OR = [
      { user: { email: { contains: query, mode: "insensitive" } } },
      { user: { name: { contains: query, mode: "insensitive" } } },
    ];
  }
  const submissions = await prisma.stepSubmission.findMany({
    where,
    include: { user: { select: { id: true, email: true, name: true } }, challenge: true },
    orderBy: { date: "desc" },
    take: 200,
  });
  res.json({ submissions });
});

const editSchema = z.object({
  steps: z.number().int().min(0).optional(),
  date: z.string().optional(),
  reason: z.string().min(3),
});

router.patch("/submissions/:id", async (req, res) => {
  const parsed = editSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid edit payload" });
    return;
  }

  const submission = await prisma.stepSubmission.findUnique({
    where: { id: req.params.id },
    include: { challenge: true },
  });
  if (!submission) {
    res.status(404).json({ error: "Submission not found" });
    return;
  }

  const tz = submission.challenge.timezone;
  const updated = await prisma.stepSubmission.update({
    where: { id: submission.id },
    data: {
      steps: parsed.data.steps ?? submission.steps,
      date: parsed.data.date
        ? toJsDate(toDateOnly(parsed.data.date, tz))
        : submission.date,
      isFlagged: (parsed.data.steps ?? submission.steps) > 100000,
      source: StepSubmissionSource.MANUAL,
    },
  });

  await prisma.auditLog.create({
    data: {
      action: "submission.edit",
      reason: parsed.data.reason,
      actorId: (req as AuthenticatedRequest).user?.id,
      challengeId: submission.challengeId,
      metadata: { submissionId: submission.id },
    },
  });

  res.json({ submission: updated });
});

const deleteSchema = z.object({ reason: z.string().min(3) });

router.delete("/submissions/:id", async (req, res) => {
  const parsed = deleteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Reason required" });
    return;
  }

  const submission = await prisma.stepSubmission.findUnique({
    where: { id: req.params.id },
  });
  if (!submission) {
    res.status(404).json({ error: "Submission not found" });
    return;
  }

  await prisma.stepSubmission.delete({ where: { id: submission.id } });
  await prisma.auditLog.create({
    data: {
      action: "submission.delete",
      reason: parsed.data.reason,
      actorId: (req as AuthenticatedRequest).user?.id,
      challengeId: submission.challengeId,
      metadata: { submissionId: submission.id },
    },
  });

  res.json({ ok: true });
});

router.get("/export/submissions", async (req, res) => {
  const challengeId = typeof req.query.challengeId === "string" ? req.query.challengeId : undefined;
  const submissions = await prisma.stepSubmission.findMany({
    where: challengeId ? { challengeId } : undefined,
    include: { user: true, challenge: true },
    orderBy: { date: "desc" },
  });
  const rows = [
    ["challenge", "email", "name", "date", "steps", "flagged"],
    ...submissions.map((submission) => [
      submission.challenge.name,
      submission.user.email,
      submission.user.name ?? "",
      DateTime.fromJSDate(submission.date, { zone: submission.challenge.timezone }).toFormat("yyyy-LL-dd"),
      submission.steps,
      submission.isFlagged ? "yes" : "no",
    ]),
  ];
  res.header("Content-Type", "text/csv");
  res.send(toCsv(rows));
});

router.get("/export/participation", async (req, res) => {
  const challengeId = typeof req.query.challengeId === "string" ? req.query.challengeId : undefined;
  if (!challengeId) {
    res.status(400).json({ error: "challengeId required" });
    return;
  }
  const members = await prisma.teamMember.findMany({
    where: { challengeId },
    include: { user: true },
  });
  const submissions = await prisma.stepSubmission.findMany({
    where: { challengeId },
  });
  const activeByUser = new Map<string, number>();
  submissions.forEach((s) => {
    activeByUser.set(s.userId, (activeByUser.get(s.userId) ?? 0) + 1);
  });
  const list = members.map((m) => ({
    email: m.user.email,
    name: m.user.name ?? "",
    days: activeByUser.get(m.userId) ?? 0,
  }));
  list.sort((a, b) => a.days - b.days);
  const rows = [
    ["email", "name", "submissionDays", "status"],
    ...list.map((r) => [r.email, r.name, r.days, r.days === 0 ? "inactive" : "active"]),
  ];
  res.header("Content-Type", "text/csv");
  res.send(toCsv(rows));
});

router.get("/export/teams", async (req, res) => {
  const challengeId = typeof req.query.challengeId === "string" ? req.query.challengeId : undefined;
  if (!challengeId) {
    res.status(400).json({ error: "challengeId required" });
    return;
  }
  const teams = await prisma.team.findMany({
    where: { challengeId },
    include: { members: { include: { user: true } }, challenge: true },
  });
  const rows: string[][] = [
    ["challenge", "team", "leader", "memberEmail", "memberName"],
    ...teams.flatMap((team) =>
      team.members.map((member) => [
        team.challenge.name,
        team.name,
        team.members.find((m) => m.isLeader)?.user.email ?? "",
        member.user.email,
        member.user.name ?? "",
      ])
    ),
  ];
  res.header("Content-Type", "text/csv");
  res.send(toCsv(rows));
});

router.get("/export/weekly", async (req, res) => {
  const challengeId = typeof req.query.challengeId === "string" ? req.query.challengeId : undefined;
  const weekYear = Number(req.query.weekYear);
  const weekNumber = Number(req.query.weekNumber);
  if (!challengeId || !weekYear || !weekNumber) {
    res.status(400).json({ error: "challengeId, weekYear, weekNumber required" });
    return;
  }
  const challenge = await prisma.challenge.findUnique({
    where: { id: challengeId },
  });
  if (!challenge) {
    res.status(404).json({ error: "Challenge not found" });
    return;
  }
  const { start, end } = getIsoWeekRange(weekYear, weekNumber, challenge.timezone);
  const submissions = await prisma.stepSubmission.findMany({
    where: {
      challengeId,
      date: {
        gte: start.toJSDate(),
        lte: end.toJSDate(),
      },
    },
    include: { user: true },
  });
  const totals = new Map<string, { email: string; name: string; steps: number }>();
  submissions.forEach((submission) => {
    const key = submission.userId;
    const current = totals.get(key) ?? {
      email: submission.user.email,
      name: submission.user.name ?? "",
      steps: 0,
    };
    current.steps += submission.steps;
    totals.set(key, current);
  });
  const rows = [
    ["email", "name", "steps"],
    ...Array.from(totals.values())
      .sort((a, b) => b.steps - a.steps)
      .map((row) => [row.email, row.name, row.steps]),
  ];
  res.header("Content-Type", "text/csv");
  res.send(toCsv(rows));
});

/**
 * Admin: weekly activity grid for a challenge.
 * Returns one row per participant with a cell for every day in the
 * intersection of the requested ISO week and the challenge's date range.
 */
router.get("/challenges/:id/activity-grid", async (req, res) => {
  const weekYear = Number(req.query.weekYear);
  const weekNumber = Number(req.query.weekNumber);
  if (!Number.isFinite(weekYear) || !Number.isFinite(weekNumber) || weekYear <= 0 || weekNumber <= 0) {
    res.status(400).json({ error: "weekYear and weekNumber required" });
    return;
  }

  const challenge = await prisma.challenge.findUnique({ where: { id: req.params.id } });
  if (!challenge) {
    res.status(404).json({ error: "Challenge not found" });
    return;
  }

  const tz = challenge.timezone;
  const challengeStart = DateTime.fromJSDate(challenge.startDate, { zone: tz }).startOf("day");
  const challengeEnd = DateTime.fromJSDate(challenge.endDate, { zone: tz }).startOf("day");
  const { start: weekMonday } = getIsoWeekRange(weekYear, weekNumber, tz);
  const weekSunday = weekMonday.plus({ days: 6 }).startOf("day");

  const gridStart = weekMonday > challengeStart ? weekMonday : challengeStart;
  const gridEnd = weekSunday < challengeEnd ? weekSunday : challengeEnd;

  const days: string[] = [];
  if (gridStart <= gridEnd) {
    for (let d = gridStart; d <= gridEnd; d = d.plus({ days: 1 })) {
      days.push(d.toFormat("yyyy-LL-dd"));
    }
  }

  const members = await prisma.teamMember.findMany({
    where: { challengeId: challenge.id },
    include: { user: true },
  });

  const submissions =
    days.length > 0
      ? await prisma.stepSubmission.findMany({
          where: {
            challengeId: challenge.id,
            date: { gte: gridStart.toJSDate(), lte: gridEnd.endOf("day").toJSDate() },
          },
        })
      : [];

  const stepsByUserDay = new Map<string, number>();
  submissions.forEach((s) => {
    const dayKey = DateTime.fromJSDate(s.date, { zone: tz }).toFormat("yyyy-LL-dd");
    stepsByUserDay.set(`${s.userId}|${dayKey}`, s.steps);
  });

  const rows = members
    .map((m) => ({
      userId: m.userId,
      email: m.user.email,
      name: m.user.name ?? "",
      cells: days.map((day) => {
        const steps = stepsByUserDay.get(`${m.userId}|${day}`);
        return { date: day, steps: steps ?? null };
      }),
    }))
    .sort((a, b) => a.email.localeCompare(b.email));

  res.json({
    challengeId: challenge.id,
    timezone: tz,
    weekYear,
    weekNumber,
    days,
    rows,
  });
});

export default router;
